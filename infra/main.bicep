// The public demo of StockPilot on the free amounts of Azure: one container on Container Apps (Consumption) and one
// Azure SQL database on the free tier. Deploy it with infra/deploy.sh; docs/deploy.md explains the choices.
// Running it again changes nothing that is already as described here.

targetScope = 'resourceGroup'

@description('Region of everything. The first free database of a subscription fixes the region of the others.')
param location string = resourceGroup().location

@description('Prefix of every name.')
@minLength(3)
@maxLength(20)
param name string = 'stockpilot'

@description('Image of the API and the web app.')
param appImage string

@description('Image of the seeder and the migrations.')
param toolsImage string

@description('Subject of the tokens that GitHub gives to the runs that may deploy. Empty: nobody deploys from GitHub.')
param githubSubject string = ''

@description('Domains of your own that the app has now, with their certificates; deploy.sh reads them from it. Whatever is not here is removed from the app.')
param customDomains array = []

@description('What the host of the web app sends to say that a request comes through it: the same value as PROXY_SECRET there. Empty: every request counts as sent straight to the app.')
@secure()
param proxySecret string = ''

@description('Private key that signs the seals of the history: P-256, PKCS#8 in base64 (docs/integrity.md). Without a default on purpose: leaving it out must stop the deployment, not take the key away from the app.')
@secure()
@minLength(80)
param integrityKey string

@description('Public keys of before, in base64: the blocks that they signed are still verified. They are not secret.')
param integrityTrustedKeys array = []

@description('Where the budget and the free-time alerts go.')
param alertEmail string

@description('First day of a month. A budget keeps the date it was created with, so deploy.sh sends that one again.')
param budgetStart string

var suffix = uniqueString(resourceGroup().id)
var databaseName = 'StockPilot'

// Built-in roles: https://learn.microsoft.com/azure/role-based-access-control/built-in-roles
var roles = {
  containerAppsContributor: '358470bc-b998-42bd-ab17-a7e34c199c0f'
  containerAppsJobsContributor: '4e3d2b60-56ae-4dc6-a233-09c8e5a82e68'
  managedIdentityOperator: 'f1a07417-d97a-45cb-824c-7a7467783830'
}

// --- Identities: nobody has a password ------------------------------------------------------------------------------

@description('The API: reads and writes the data and runs procedures.')
resource appIdentity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: '${name}-app'
  location: location
}

@description('The seeder and the migrations: administrator of the SQL server.')
resource toolsIdentity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: '${name}-tools'
  location: location
}

@description('GitHub Actions: changes the images of the app and of the job, and starts the job.')
resource deployIdentity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = if (!empty(githubSubject)) {
  name: '${name}-deploy'
  location: location

  // Only runs of the main branch of this repository get a token. There is no key to store or to leak.
  resource github 'federatedIdentityCredentials' = {
    name: 'github-main'
    properties: {
      issuer: 'https://token.actions.githubusercontent.com'
      subject: githubSubject
      audiences: ['api://AzureADTokenExchange']
    }
  }
}

// --- Database ---------------------------------------------------------------------------------------------------------

resource sqlServer 'Microsoft.Sql/servers@2023-08-01' = {
  name: '${name}-${suffix}'
  location: location
  properties: {
    minimalTlsVersion: '1.2'
    publicNetworkAccess: 'Enabled'
    administrators: {
      administratorType: 'ActiveDirectory'
      azureADOnlyAuthentication: true
      principalType: 'Application'
      login: toolsIdentity.name
      // For an application, the client id: https://learn.microsoft.com/azure/azure-sql/database/authentication-azure-ad-only-authentication-create-server
      sid: toolsIdentity.properties.clientId
      tenantId: tenant().tenantId
    }
  }

  // Opens the server to every service in Azure, not only to this app: the Consumption plan has no fixed address of its
  // own without paying for a network. What protects the data is that only the two identities above can sign in.
  resource azureServices 'firewallRules' = {
    name: 'AllowAllWindowsAzureIps'
    properties: {
      startIpAddress: '0.0.0.0'
      endIpAddress: '0.0.0.0'
    }
  }
}

resource database 'Microsoft.Sql/servers/databases@2023-08-01' = {
  parent: sqlServer
  name: databaseName
  location: location
  sku: {
    name: 'GP_S_Gen5'
    tier: 'GeneralPurpose'
    family: 'Gen5'
    capacity: 2
  }
  properties: {
    // 100,000 vCore seconds and 32 GB a month. When they run out the database stops until the next month; the other
    // choice, BillOverUsage, charges for the rest and cannot be undone.
    useFreeLimit: true
    freeLimitExhaustionBehavior: 'AutoPause'
    // The default, 60 minutes. With the free limit and AutoPause, Azure refuses any other value (ProvisioningDisabled:
    // "Only default value for auto pause delay is allowed").
    autoPauseDelay: 60
    minCapacity: json('0.5')
    maxSizeBytes: 34359738368
    requestedBackupStorageRedundancy: 'Local'
    zoneRedundant: false
    collation: 'SQL_Latin1_General_CP1_CI_AS'
  }
}

// --- Container ----------------------------------------------------------------------------------------------------------

resource environment 'Microsoft.App/managedEnvironments@2024-03-01' = {
  name: name
  location: location
  properties: {
    // Without appLogsConfiguration the logs are not stored, which would be billed. They can be read while it runs:
    // az containerapp logs show --follow
    workloadProfiles: [
      {
        name: 'Consumption'
        workloadProfileType: 'Consumption'
      }
    ]
  }
}

// Only the app signs. The job that migrates is the administrator of the database: with the key too, it could rewrite the
// history and nobody would notice.
var integrityEnv = concat([
  { name: 'Integrity__SigningKey', secretRef: 'integrity-key' }
], map(integrityTrustedKeys, (key, i) => { name: 'Integrity__TrustedPublicKeys__${i}', value: key }))

var connectionString = 'Server=tcp:${sqlServer.properties.fullyQualifiedDomainName},1433;Database=${databaseName};Encrypt=True;Connect Timeout=15'

resource app 'Microsoft.App/containerApps@2024-03-01' = {
  name: name
  location: location
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: {
      '${appIdentity.id}': {}
    }
  }
  properties: {
    environmentId: environment.id
    workloadProfileName: 'Consumption'
    configuration: {
      activeRevisionsMode: 'Single'
      maxInactiveRevisions: 2
      secrets: concat([
        { name: 'integrity-key', value: integrityKey }
      ], empty(proxySecret) ? [] : [
        { name: 'proxy-secret', value: proxySecret }
      ])
      ingress: {
        external: true
        targetPort: 8080
        // Answers http with a redirect to https.
        allowInsecure: false
        customDomains: customDomains
      }
    }
    template: {
      containers: [
        {
          name: 'app'
          image: appImage
          resources: {
            cpu: json('0.25')
            memory: '0.5Gi'
          }
          env: concat([
            { name: 'ConnectionStrings__StockPilot', value: connectionString }
            { name: 'AZURE_CLIENT_ID', value: appIdentity.properties.clientId }
            { name: 'Hosting__BehindProxy', value: 'true' }
          ], integrityEnv, empty(proxySecret) ? [] : [
            { name: 'Hosting__ProxySecret', secretRef: 'proxy-secret' }
          ])
          // /health does not touch the database in the demo, so the probes do not keep it awake.
          probes: [
            {
              type: 'Startup'
              httpGet: { path: '/health', port: 8080 }
              periodSeconds: 2
              failureThreshold: 60
            }
            {
              type: 'Liveness'
              httpGet: { path: '/health', port: 8080 }
              periodSeconds: 30
            }
          ]
        }
      ]
      // One replica at most: it bounds the cost, and the limits per visitor live in its memory.
      scale: {
        minReplicas: 0
        maxReplicas: 1
      }
    }
  }
}

resource toolsJob 'Microsoft.App/jobs@2024-03-01' = {
  name: '${name}-tools'
  location: location
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: {
      '${toolsIdentity.id}': {}
    }
  }
  properties: {
    environmentId: environment.id
    workloadProfileName: 'Consumption'
    configuration: {
      triggerType: 'Manual'
      replicaTimeout: 1800
      replicaRetryLimit: 0
      manualTriggerConfig: {
        parallelism: 1
        replicaCompletionCount: 1
      }
    }
    template: {
      containers: [
        {
          name: 'tools'
          image: toolsImage
          // Fills the database the first time; afterwards it only applies the pending migrations.
          args: [
            '--existing'
            '--keep-data'
            '--demo'
            '--app-user'
            '${appIdentity.name}=${appIdentity.properties.clientId}'
          ]
          resources: {
            cpu: json('1')
            memory: '2Gi'
          }
          env: [
            { name: 'ConnectionStrings__StockPilot', value: connectionString }
            { name: 'AZURE_CLIENT_ID', value: toolsIdentity.properties.clientId }
          ]
        }
      ]
    }
  }
  dependsOn: [database, sqlServer::azureServices]
}

// --- What GitHub may do -------------------------------------------------------------------------------------------------

resource deployApps 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (!empty(githubSubject)) {
  name: guid(app.id, 'deploy', roles.containerAppsContributor)
  scope: app
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.containerAppsContributor)
    principalId: deployIdentity!.properties.principalId
    principalType: 'ServicePrincipal'
  }
}

resource deployJobs 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (!empty(githubSubject)) {
  name: guid(toolsJob.id, 'deploy', roles.containerAppsJobsContributor)
  scope: toolsJob
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.containerAppsJobsContributor)
    principalId: deployIdentity!.properties.principalId
    principalType: 'ServicePrincipal'
  }
}

// Saving a container app or a job also needs permission on the environment it runs in and on the identity it uses.
resource deployEnvironment 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (!empty(githubSubject)) {
  name: guid(environment.id, 'deploy', roles.containerAppsContributor)
  scope: environment
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.containerAppsContributor)
    principalId: deployIdentity!.properties.principalId
    principalType: 'ServicePrincipal'
  }
}

resource deployAppIdentity 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (!empty(githubSubject)) {
  name: guid(appIdentity.id, 'deploy', roles.managedIdentityOperator)
  scope: appIdentity
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.managedIdentityOperator)
    principalId: deployIdentity!.properties.principalId
    principalType: 'ServicePrincipal'
  }
}

resource deployToolsIdentity 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (!empty(githubSubject)) {
  name: guid(toolsIdentity.id, 'deploy', roles.managedIdentityOperator)
  scope: toolsIdentity
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.managedIdentityOperator)
    principalId: deployIdentity!.properties.principalId
    principalType: 'ServicePrincipal'
  }
}

// --- Alerts ---------------------------------------------------------------------------------------------------------------

@description('Everything here should cost nothing: the first dollar is worth an email. It warns; it does not stop anything.')
resource budget 'Microsoft.Consumption/budgets@2023-11-01' = {
  name: '${name}-budget'
  properties: {
    category: 'Cost'
    amount: 1
    timeGrain: 'Monthly'
    timePeriod: {
      startDate: budgetStart
    }
    notifications: {
      Actual10Percent: {
        enabled: true
        operator: 'GreaterThanOrEqualTo'
        threshold: 10
        thresholdType: 'Actual'
        contactEmails: [alertEmail]
      }
      Forecasted100Percent: {
        enabled: true
        operator: 'GreaterThanOrEqualTo'
        threshold: 100
        thresholdType: 'Forecasted'
        contactEmails: [alertEmail]
      }
    }
  }
}

resource mail 'Microsoft.Insights/actionGroups@2023-01-01' = {
  name: '${name}-mail'
  location: 'global'
  properties: {
    enabled: true
    groupShortName: 'stockpilot'
    emailReceivers: [
      {
        name: 'owner'
        emailAddress: alertEmail
        useCommonAlertSchema: true
      }
    ]
  }
}

@description('Less than a fifth of the free database time of the month is left.')
resource freeTimeAlert 'Microsoft.Insights/metricAlerts@2018-03-01' = {
  name: '${name}-free-database-time'
  location: 'global'
  properties: {
    severity: 2
    enabled: true
    scopes: [database.id]
    evaluationFrequency: 'PT1H'
    windowSize: 'PT1H'
    criteria: {
      'odata.type': 'Microsoft.Azure.Monitor.SingleResourceMultipleMetricCriteria'
      allOf: [
        {
          criterionType: 'StaticThresholdCriterion'
          name: 'remaining'
          metricName: 'free_amount_remaining'
          timeAggregation: 'Minimum'
          operator: 'LessThan'
          threshold: 20000
        }
      ]
    }
    actions: [
      {
        actionGroupId: mail.id
      }
    ]
  }
}

output url string = 'https://${app.properties.configuration.ingress.fqdn}'
output appName string = app.name
output jobName string = toolsJob.name
// They open nothing by themselves: they say who asks, and only GitHub can prove that it is this repository.
output githubClientId string = empty(githubSubject) ? '' : deployIdentity!.properties.clientId
output tenantId string = tenant().tenantId
output subscriptionId string = subscription().subscriptionId
