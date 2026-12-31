# The public demo on free plans

| Part | Where it is | Sleeps |
| --- | --- | --- |
| The web app, at the address of the demo | [Vercel](https://vercel.com/docs/plans/hobby), built from `web/` as [`web/vercel.json`](../web/vercel.json) says | No |
| The API | One container on Azure Container Apps, with a copy of the web app inside | Yes |
| The database | Azure SQL | Yes |

Vercel passes `/api/*` on to the container, so the browser sees a single address: the session cookie stays `SameSite=Strict` and there is no CORS. The page and the pictures of a shared link never wait for Azure. The container's own address works too, with everything in it, and does not need Vercel.

One container on [Azure Container Apps](https://learn.microsoft.com/azure/container-apps/billing), with 0 to 1 replicas, and one database on the [free offer of Azure SQL](https://learn.microsoft.com/azure/azure-sql/database/free-offer). The files are the [`Dockerfile`](../Dockerfile), [`infra/`](../infra) and the `image` and `deploy` jobs of [`ci.yml`](../.github/workflows/ci.yml).

> **Cost.** The database cannot cost anything: when its free amount runs out, it stops until the next month. The container can: Container Apps has no such stop and bills what goes over its free amount. With one replica of this size that is about 14 USD in a month in which it never sleeps. The budget sends an email; it does not stop anything. See [Costs](#costs).

## Put it online

First Azure, which is a complete demo by itself; then, if you want, [the web app on Vercel](#the-web-app-on-vercel). What you do by hand, once:

1. Create an [Azure account](https://azure.microsoft.com/pricing/purchase-options/azure-account). The scripts need the Owner role on the subscription, which is what its creator has.
2. Merge to `main`. The CI workflow tests the images and publishes them as `ghcr.io/<owner>/<repository>/app` and `/tools`.
   The first push of each new package can answer `denied`, and the next one works: run the failed job again, once per package.
3. Nothing to do for a public repository: its packages are public from the start, so Azure downloads them without a password. If the repository is private, make both public by hand (**Package settings**, **Change visibility**), which [cannot be undone](https://docs.github.com/en/packages/learn-github-packages/configuring-a-packages-access-control-and-visibility). The images hold the compiled code and fictional data settings, no secrets.
4. Open the [Cloud Shell](https://learn.microsoft.com/azure/cloud-shell/overview) of the Azure portal (Bash), which is already signed in, and run:

   ```bash
   git clone https://github.com/<owner>/<repository>.git && cd <repository>
   # Only the first time: the key of the seals. Save it before going on (see "The key of the seals")
   export INTEGRITY_KEY=$(pwsh -NoProfile -Command '[Convert]::ToBase64String([Security.Cryptography.ECDsa]::Create([Security.Cryptography.ECCurve]::CreateFromValue("1.2.840.10045.3.1.7")).ExportPkcs8PrivateKey())')
   ALERT_EMAIL=you@example.com GITHUB_REPOSITORY=<owner>/<repository> infra/deploy.sh
   ```

   Use the Cloud Shell, Linux or WSL: Git Bash on Windows does not work, because the scripts need `jq` and the Azure CLI there ends its lines with CRLF.

   Everything goes to `eastus2` unless you add `LOCATION=`. Some subscriptions cannot create SQL servers in some regions; `eastus2` refused one and `LOCATION=centralus` worked. Give the same `LOCATION` every time you run it. To change region after a failed attempt, first delete the resource group (`az group delete -n stockpilot-demo`), because a group cannot move.

   If the repository is private, add `GITHUB_SUBJECT=` with the text that the `deploy` job of the CI workflow printed.
5. On GitHub, under **Settings > Secrets and variables > Actions > Secrets**, create the three secrets that the script prints: `AZURE_CLIENT_ID`, `AZURE_TENANT_ID` and `AZURE_SUBSCRIPTION_ID`. They open nothing by themselves, but the logs of a public repository are public and [GitHub hides the secrets in them](https://docs.github.com/en/actions/concepts/security/secrets), not the variables. With another resource group, add its name as the variable `AZURE_RESOURCE_GROUP`. From then on, every merge to `main` updates the demo; without the secrets, the `deploy` job does nothing in Azure.

`deploy.sh` does the rest:

- creates the resource group `stockpilot-demo` and everything in [`main.bicep`](../infra/main.bicep): identities, SQL server, free database, container, job, budget and alerts;
- runs the job that creates the tables, loads the data and gives the app its permissions;
- opens the demo, signs in and reads data, and prints the address.

Running it again is safe. It keeps the data, the versions in use, the [secret shared with Vercel](#the-web-app-on-vercel), [the key of the seals](#the-key-of-the-seals) and any domain the app has, and puts the resources back as the file describes them.

## Look after it

| To | Do |
| --- | --- |
| Load the data from zero | `RESOURCE_GROUP=stockpilot-demo infra/run-tools.sh --reload` in the Cloud Shell |
| Check that it works | `infra/check-demo.sh https://<address>`, with the address of the web app or that of the container |
| See what the app logs | `az containerapp logs show -g stockpilot-demo -n stockpilot --follow`, while it is awake. [Logs are not stored](https://learn.microsoft.com/azure/container-apps/log-options), because storing them is billed |
| See how much free database time is left | The metric **Free amount remaining** of the database, in the portal |
| See whether the history is sealed | The **Integrity** page of the demo. Its key is [below](#the-key-of-the-seals) |
| Stop it | `az rest --method post --url "$(az containerapp show -g stockpilot-demo -n stockpilot --query id -o tsv)/stop?api-version=2024-03-01"`. [Stopped](https://learn.microsoft.com/rest/api/resource-manager/containerapps/container-apps/stop), nobody can wake it. The same with `/start` opens it again. Do not use `az containerapp ingress disable`: it deletes the domain of the app |
| Go back to an earlier version | `az containerapp update -g stockpilot-demo -n stockpilot --image ghcr.io/<owner>/<repository>/app:<commit>`. The database is not taken back |
| Remove everything | `az group delete -n stockpilot-demo` |

## The key of the seals

The history of the demo is [sealed](integrity.md) with a private key that whoever deploys provides. `deploy.sh` does not create one: a key that nobody saved, or a second one made by accident, would leave the history looking as if someone had rewritten it.

**The first time**, also for a demo that was already online without a key:

```bash
export INTEGRITY_KEY=$(pwsh -NoProfile -Command '[Convert]::ToBase64String([Security.Cryptography.ECDsa]::Create([Security.Cryptography.ECCurve]::CreateFromValue("1.2.840.10045.3.1.7")).ExportPkcs8PrivateKey())')
[[ $INTEGRITY_KEY == MIGHAgEAMBMGByqGSM49AgEG* ]] && echo 'It has the right shape' || echo 'Do not use it'
echo "$INTEGRITY_KEY"   # save it in a password manager, then: clear
```

That is for the Cloud Shell, which [has PowerShell](https://learn.microsoft.com/azure/cloud-shell/features): .NET makes the key and [writes it in PKCS#8](https://learn.microsoft.com/dotnet/api/system.security.cryptography.asymmetricalgorithm.exportpkcs8privatekey). In another Linux or WSL, without PowerShell, the first line can be:

```bash
export INTEGRITY_KEY=$(openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 | openssl pkcs8 -topk8 -nocrypt -outform DER | base64 -w0)
```

Check it with the same second line, which does not show the key: a P-256 key in PKCS#8, as both commands write it, starts like that. In the Cloud Shell, the key that `openssl` gave did not, without any error and for a reason we do not know. That is why the guide does not use it there.

The history of the terminal keeps the command and not the key. If you already have it, `read -rs INTEGRITY_KEY && export INTEGRITY_KEY` takes it without showing it. Then run `infra/deploy.sh` as always, and `unset INTEGRITY_KEY`.

**Afterwards nothing**: without the variable, `deploy.sh` keeps the key that the app has. It stops before changing anything when

- there is no key, neither in the variable nor in the app;
- the variable has something that is not a P-256 private key in PKCS#8;
- the variable has another key than the app.

**To change it on purpose**, run it once with the new one in `INTEGRITY_KEY` and `ROTATE_INTEGRITY_KEY=yes`. The public key of the previous one goes to `Integrity__TrustedPublicKeys`, so its blocks are still verified, and later runs keep it there.

The container keeps the key as its secret `integrity-key`. The job that migrates does not have it: it is the administrator of the database, and whoever has both can rewrite the history without a trace. The script never prints it nor passes it as an argument of a command. Whoever has a Contributor role on the container app in Azure [can read its secrets](https://learn.microsoft.com/azure/container-apps/manage-secrets), and the identity that GitHub deploys with has one. So whoever can merge to `main` can reach both the database and the key: against them, what counts is a receipt kept elsewhere.

`infra/test-deploy.sh` tests all this without Azure, and CI runs it.

## The web app on Vercel

Once, after the demo works at the address of the container. Nothing changes for visitors until step 5.

1. **Create the secret** that tells the API which requests come through Vercel (see [Behind the proxies](#choices)), and give it to the container first:

   ```bash
   export PROXY_SECRET=$(openssl rand -hex 32)
   ALERT_EMAIL=you@example.com GITHUB_REPOSITORY=<owner>/<repository> LOCATION=<the same as before> infra/deploy.sh
   echo "$PROXY_SECRET"   # for step 3; do not keep it anywhere else
   ```

   The container keeps it as its secret `proxy-secret` and reads it as `Hosting__ProxySecret`. Later runs of `deploy.sh` without the variable keep it. The version of the API that is online must already know that setting.
2. **Check the address of the container** in `routes` of `web/vercel.json`. It changes if the environment of Container Apps is created again.
3. **Create the project** on Vercel from the GitHub repository, with `web` as its **Root Directory**; the file says the rest. Before the first deployment add the [environment variable](https://vercel.com/docs/environment-variables) `PROXY_SECRET`, for **Production** only and of the type that cannot be read again. A new value needs a new deployment.
4. **Try it** at the `vercel.app` address of the project: `infra/check-demo.sh https://<project>.vercel.app`.
5. **Move the domain.** For `demo.example.com`:
   - If `example.com` has CAA records, add `0 issue "letsencrypt.org"`, [the authority that Vercel uses](https://vercel.com/docs/domains/troubleshooting).
   - Some hours before, lower the TTL of the record to the minimum.
   - Add the domain to the project, under **Settings > Domains**. It shows the CNAME that this project needs, and a TXT `_vercel` if another account has the domain.
   - Vercel gives the domain its certificate when the DNS points to it, so the first moments can fail, and a browser that was here before does not let anyone skip that error (HSTS). To avoid it, [issue the certificate before](https://vercel.com/docs/domains/pre-generating-ssl-certs): `vercel certs issue demo.example.com --challenge-only` gives a TXT record; with it in place, the same command without the option issues the certificate. That page has examples with a whole domain, not with a subdomain.
   - Change the CNAME `demo` to the value of the project.
6. **Clean up the next day**, when no one has the old record any more. The container no longer needs the domain, its certificate or the TXT `asuid.demo`:

   ```bash
   az containerapp hostname delete -g stockpilot-demo -n stockpilot --hostname demo.example.com
   az containerapp env certificate list -g stockpilot-demo -n stockpilot -o table
   az containerapp env certificate delete -g stockpilot-demo -n stockpilot --certificate <name>
   ```

To go back, point the CNAME to the container before step 6.

**Deployments.** Vercel builds each merge to `main` by itself, and the CI workflow deploys the API when its tests pass, which takes longer. So a change that needs both sides goes in two merges: **first the API**, in a way that the web app of before still understands, and the web app when the API is online. Other branches are not deployed (`git.deploymentEnabled`): a preview would write in the data of the real demo.

**To change the secret**, run step 1 with a new value, then `az containerapp revision restart -g stockpilot-demo -n stockpilot --revision <name>` ([a running container does not see the new one](https://learn.microsoft.com/azure/container-apps/manage-secrets)), change the variable on Vercel and deploy again there. Between both, the demo works, but all its visitors share the limits of one address.

## What a visitor sees

- **After a quiet time**, the page appears at once and, if [the container takes long to start](https://learn.microsoft.com/azure/container-apps/cold-start), says after 4 seconds that the demo is waking up. It gives up after a minute and a half without any answer. At the address of the container there is no page until it starts. On signing in, the same notice waits for the database, [about a minute](https://learn.microsoft.com/azure/azure-sql/database/serverless-tier-auto-pause-resume), and then continues with what the visitor was doing.
- **Every day** the data goes back to how it started. The app says so, with the hour. The day changes at 06:00 UTC, and the first request after that puts the data back. A day without visits does not wake the database.
- **When the free database time runs out**, the sign-in page still opens, and signing in says that the demo is paused until next month.
- **Someone who overdoes it** gets a message that says which limit was reached and when to try again.

## Costs

Free every month: [100,000 vCore seconds, 32 GB of data and 32 GB of backups](https://learn.microsoft.com/azure/azure-sql/database/free-offer) of Azure SQL; [180,000 vCPU seconds, 360,000 GiB seconds and 2 million requests](https://learn.microsoft.com/azure/container-apps/billing) of Container Apps, shared by everything in the subscription.

These are estimates, not measurements on Azure.

| | Database | Container |
| --- | --- | --- |
| Uses while awake and idle | 0.683 vCore: a third of its [minimum of 2.05 GB](https://learn.microsoft.com/azure/azure-sql/database/resource-limits-vcore-single-databases), which is [more than the 0.5 vCore minimum](https://learn.microsoft.com/azure/azure-sql/database/serverless-tier-billing) | 0.25 vCPU and 0.5 GiB |
| Free time awake per month | 100,000 / 0.683 = 146,341 s, **about 40 hours** | 180,000 / 0.25 = 720,000 s, **200 hours** |
| Goes to sleep | 60 minutes after the last use, [plus 1 to 10 to pause](https://learn.microsoft.com/azure/azure-sql/database/serverless-tier-auto-pause-resume) | [5 minutes](https://learn.microsoft.com/azure/container-apps/scale-app) after the last request |
| A visit of 10 minutes, alone | 72 to 81 minutes awake | 15 minutes awake |
| Visits a month, each one alone | **30 to 33** | 800 |

The arithmetic of the database:

```
billed while idle    2.05 GB / 3                                    = 0.683 vCore
free time awake      100,000 vCore s / 0.683 = 146,341 s            = 2,439 min = 40.6 h
one visit alone      10 min + 1 min until the app disconnects
                     + 60 min of delay + 1 to 10 min to pause       = 72 to 81 min
visits a month       2,439 / 81 to 2,439 / 72                       = 30 to 33
cost of one visit    72 to 81 min x 60 x 0.683                      = 2,950 to 3,320 vCore s, 3% of the month
```

The 60 minutes come from the answer of Azure, not from the page of the free offer. [That page](https://learn.microsoft.com/azure/azure-sql/database/free-offer) (October 2026) gives 100,000 vCore seconds and a fixed delay of 15 minutes, but the deployment of December 2026 refused 15: `Only default value for auto pause delay is allowed for Free Limit database with auto pause exhaustion behavior`. The [default of a General Purpose serverless database](https://learn.microsoft.com/azure/azure-sql/database/serverless-tier-auto-pause-resume) is 60, and the database that was created has 60. If it turns out to pause after 15, a visit takes 27 to 36 minutes and the month stands 67 to 90.

- The database is the limit. Visits at the same time or one after another share the time awake, so ten people in one hour cost less than twice one alone. One separate visit a day is the most it stands for a whole month.
- Heavy work counts for more than 0.683 while it lasts, up to 2 vCores: a calculation of the plan takes seconds, a full load some minutes.
- Each deployment wakes the database for its migrations: about 63 to 72 minutes awake, so 2,600 to 2,950 vCore seconds, 3% of the month and as much as a visit. Group the merges to `main`.
- An alert arrives when less than 20,000 vCore seconds are left: 8 hours awake, or 6 separate visits.
- The data takes about 0.25 GB.
- The container goes over its free amount only if something keeps asking for pages for more than 200 hours in a month, for example a monitoring service or a crawler (`robots.txt` asks them not to). Awake the whole month: 477,000 vCPU seconds and 954,000 GiB seconds over the free amount, at 0.000024 and 0.000003 USD ([prices of East US 2 and Central US](https://azure.microsoft.com/pricing/details/container-apps/), December 2026), about 14 USD. **Do not point an uptime monitor at the demo.**
- Vercel's Hobby plan costs nothing and [gives each month](https://vercel.com/docs/limits/fair-use-guidelines) 100 GB to visitors, 10 GB between Vercel and the container and a million requests. It does not bill what goes over: it can stop the account's projects. It is only for [personal or non-commercial use](https://vercel.com/legal/terms). Each call to the API counts there and in Container Apps.
- The budget is 1 USD a month and warns at 0.10 USD and when Azure forecasts 1 USD. Cost data arrives hours late.
- A new account with free credit has a [spending limit](https://learn.microsoft.com/azure/cost-management-billing/manage/spending-limit) that does stop everything. A pay-as-you-go subscription has none.

## Choices

**Azure SQL.**
- *AutoPause is set explicitly.* The other behavior, `BillOverUsage`, charges for the rest of the month and [cannot be undone](https://learn.microsoft.com/azure/azure-sql/database/free-offer).
- *The scripts, the seeder and the migrations run inside a database that exists.* No `CREATE DATABASE`, `USE`, file options or [anything else Azure SQL lacks](https://learn.microsoft.com/azure/azure-sql/database/transact-sql-tsql-differences-sql-server). The seeder refuses a database with data unless it is told to keep or replace it.
- *The server accepts connections from [every service in Azure](https://learn.microsoft.com/azure/azure-sql/database/firewall-configure),* other subscriptions included, because this plan has no fixed address without a paid network. Passwords are turned off on the server, so only the two identities below can sign in.

**No passwords.** The app and the job sign in with [managed identities](https://learn.microsoft.com/azure/container-apps/managed-identity). SqlClient 7 moved its support for them to another package; asking the endpoint for the token takes a few lines, so there is no new package (see `DatabaseConnections.cs`). The job is the administrator of the SQL server. The app can only read, write and execute.

**GitHub signs in with [OpenID Connect](https://learn.microsoft.com/azure/developer/github/connect-from-azure-openid-connect).** Azure trusts the runs of `main` in this repository and no others. That identity can change the container and the job, and nothing else directly; since it chooses the image of the job, whoever can merge to `main` controls the database.

**A sleeping database.** The app retries [the errors of a database that resumes](https://learn.microsoft.com/azure/azure-sql/database/troubleshoot-common-errors-issues) only while opening a connection, before any command is sent. A write that is cut halfway is never repeated: the visitor is told to check whether it was saved. The health probes do not touch the database.

**Putting the data back.** `demo.ResetData` compares the tables with a copy taken when they were loaded and corrects only the differences, in one transaction under a lock. On a development machine it took 1.4 s with 71,581 changed rows. It runs only with `Demo:Enabled` and `Demo:ResetDaily`, and refuses a database without that copy or with users who are not the demo's.

**Behind the proxies.** The app takes the visitor's address from the last entry of `X-Forwarded-For`, [the one Container Apps adds](https://learn.microsoft.com/azure/container-apps/ingress-overview); a visitor can only invent the ones before it. For what comes through Vercel, that last entry is Vercel's and the one before is the visitor's, [which Vercel writes itself](https://vercel.com/docs/headers/request-headers). Believing it always would let anyone who calls the container directly invent an address and escape the limits. So Vercel adds a secret to each request it passes on (`X-StockPilot-Proxy-Secret`), and only with the right one does the app read one entry further, and the name of the site in `X-Forwarded-Host`. Without the secret, or with another, a request counts as sent straight to the container. The secret only decides whose address is believed; it gives no access.

**No cache for the API.** Its answers say `no-store`, and `vercel.json` turns off the cache of what it passes on. The page is checked on each visit; the files with a hash in their name are kept for a year. A test compares these headers with those that the API sends with its copy of the web app.

**A host that compresses.** Vercel compresses the answers of the API and marks their `ETag` as weak (`W/`). The API refuses a weak version in `If-Match`, so the web app takes the mark off. Any other host must let `ETag` and `If-Match` through: one that removes or rewrites them breaks every change to an order or a transfer. After moving the hosting, save the lines of an order and ship a transfer.

The keys of the session cookies are in the database, so a restart signs nobody out.

**Limits.** They are in [`appsettings.Demo.json`](../src/StockPilot.Api/appsettings.Demo.json): per address, 300 reads and 30 changes a minute and 300 changes a day; for everybody, 200 documents, 200 lines in each and 20,000 movements until the data goes back; 64 KB per request. The counts per address are in the memory of the one replica, so they start again when it sleeps.

## Not tested on Azure yet

This was written before the first deployment, in December 2026, which accepted everything in `main.bicep` except the pause delay, since corrected. The images and the permissions are tested in CI against SQL Server. These still have to be confirmed on Azure:

- the delay with which the free database really pauses, and whether the roles given to GitHub are enough;
- the sign-in with managed identities and `CREATE USER ... TYPE = E`, which SQL Server on a PC does not accept;
- the real resume of the database: its time and its errors;
- the error of a month that ran out, whose number is not documented. The app looks for 42119 and for the words "monthly free amount"; if Azure sends something else, visitors see "this is taking longer than usual";
- that the visitor's address arrives as documented;
- the time to load the data, 17 s on a development machine and longer here, and to start the container.

And on Vercel, which was tried only behind a local stand-in for both proxies:

- that the address of the visitor arrives as documented: after signing in from two networks, more than 300 reads in a minute from one must not stop the other;
- that a visitor who sends `X-StockPilot-Proxy-Secret` gets nothing by it, and that the variable reaches the API;
- that `X-Forwarded-Host` passes through Container Apps; only browsers without `Sec-Fetch-Site` need it;
- the headers and the absence of cache on the answers of the API, and how long a sleeping container takes through Vercel, which waits [120 seconds](https://vercel.com/docs/limits);
- that a branch other than `main` is not deployed.
