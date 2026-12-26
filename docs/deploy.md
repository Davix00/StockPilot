# The public demo on Azure's free amounts

One container (the API and the web app) on [Azure Container Apps](https://learn.microsoft.com/azure/container-apps/billing), with 0 to 1 replicas, and one database on the [free offer of Azure SQL](https://learn.microsoft.com/azure/azure-sql/database/free-offer). Both sleep when nobody uses them. The files are the [`Dockerfile`](../Dockerfile), [`infra/`](../infra) and the `image` and `deploy` jobs of [`ci.yml`](../.github/workflows/ci.yml).

> **Cost.** The database cannot cost anything: when its free amount runs out, it stops until the next month. The container can: Container Apps has no such stop and bills what goes over its free amount. With one replica of this size that is about 14 USD in a month in which it never sleeps. The budget sends an email; it does not stop anything. See [Costs](#costs).

## Put it online

What you do by hand, once:

1. Create an [Azure account](https://azure.microsoft.com/pricing/purchase-options/azure-account). The scripts need the Owner role on the subscription, which is what its creator has.
2. Merge to `main`. The CI workflow tests the images and publishes them as `ghcr.io/<owner>/<repository>/app` and `/tools`.
3. Make both packages public, so that Azure can download them without a password: on GitHub, open each package, **Package settings**, **Change visibility**. [This cannot be undone](https://docs.github.com/en/packages/learn-github-packages/configuring-a-packages-access-control-and-visibility). The images hold the compiled code and fictional data settings, no secrets.
4. Open the [Cloud Shell](https://learn.microsoft.com/azure/cloud-shell/overview) of the Azure portal (Bash), which is already signed in, and run:

   ```bash
   git clone https://github.com/<owner>/<repository>.git && cd <repository>
   ALERT_EMAIL=you@example.com GITHUB_REPOSITORY=<owner>/<repository> infra/deploy.sh
   ```

   If the repository is private, add `GITHUB_SUBJECT=` with the text that the `deploy` job of the CI workflow printed.
5. On GitHub, under **Settings > Secrets and variables > Actions > Variables**, create the four variables that the script prints. They are identifiers, not secrets. From then on, every merge to `main` updates the demo.

`deploy.sh` does the rest:

- creates the resource group `stockpilot-demo` and everything in [`main.bicep`](../infra/main.bicep): identities, SQL server, free database, container, job, budget and alerts;
- runs the job that creates the tables, loads the data and gives the app its permissions;
- opens the demo, signs in and reads data, and prints the address.

Running it again is safe. It keeps the data and the versions in use, and puts the resources back as the file describes them.

## Look after it

| To | Do |
| --- | --- |
| Load the data from zero | `RESOURCE_GROUP=stockpilot-demo infra/run-tools.sh --reload` in the Cloud Shell |
| Check that it works | `infra/check-demo.sh https://<address>` |
| See what the app logs | `az containerapp logs show -g stockpilot-demo -n stockpilot --follow`, while it is awake. [Logs are not stored](https://learn.microsoft.com/azure/container-apps/log-options), because storing them is billed |
| See how much free database time is left | The metric **Free amount remaining** of the database, in the portal |
| Stop it | `az containerapp ingress disable -g stockpilot-demo -n stockpilot`. Without an address nobody can wake it. `infra/deploy.sh` opens it again |
| Go back to an earlier version | `az containerapp update -g stockpilot-demo -n stockpilot --image ghcr.io/<owner>/<repository>/app:<commit>`. The database is not taken back |
| Remove everything | `az group delete -n stockpilot-demo` |

## What a visitor sees

- **After a quiet time**, the page takes some seconds to appear, while [the container starts](https://learn.microsoft.com/azure/container-apps/cold-start). On signing in, a "waking up the demo" screen waits for the database, [about a minute](https://learn.microsoft.com/azure/azure-sql/database/serverless-tier-auto-pause-resume), and then continues with what the visitor was doing.
- **Every day** the data goes back to how it started. The app says so, with the hour. The day changes at 06:00 UTC, and the first request after that puts the data back. A day without visits does not wake the database.
- **When the free database time runs out**, the sign-in page still opens, and signing in says that the demo is paused until next month.
- **Someone who overdoes it** gets a message that says which limit was reached and when to try again.

## Costs

Free every month: [100,000 vCore seconds, 32 GB of data and 32 GB of backups](https://learn.microsoft.com/azure/azure-sql/database/free-offer) of Azure SQL; [180,000 vCPU seconds, 360,000 GiB seconds and 2 million requests](https://learn.microsoft.com/azure/container-apps/billing) of Container Apps, shared by everything in the subscription.

These are estimates, not measurements on Azure.

| | Database | Container |
| --- | --- | --- |
| Uses while awake and idle | 0.683 vCore: a third of its [minimum of 2.05 GB](https://learn.microsoft.com/azure/azure-sql/database/resource-limits-vcore-single-databases), which is [more than the 0.5 vCore minimum](https://learn.microsoft.com/azure/azure-sql/database/serverless-tier-billing) | 0.25 vCPU and 0.5 GiB |
| Free time awake per month | 100,000 / 0.683 = 146,000 s, **about 40 hours** | 180,000 / 0.25 = 720,000 s, **200 hours** |
| Goes to sleep | 15 minutes after the last use, [the shortest there is](https://learn.microsoft.com/azure/azure-sql/database/serverless-tier-auto-pause-resume), and 1 to 10 more to pause | [5 minutes](https://learn.microsoft.com/azure/container-apps/scale-app) after the last request |
| A visit of 10 minutes, alone | 27 to 36 minutes awake | 15 minutes awake |
| Visits a month, each one alone | **70 to 90** | 800 |

- The database is the limit. Visits at the same time or one after another share the time awake, so ten people in one hour cost little more than one. Three separate visits a day are the most it stands for a whole month.
- Heavy work counts for more than 0.683 while it lasts, up to 2 vCores: a calculation of the plan takes seconds, a full load some minutes.
- Each deployment wakes the database for its migrations: about 1,000 vCore seconds, 1% of the month.
- An alert arrives when less than 20,000 vCore seconds are left.
- The data takes about 0.25 GB.
- The container goes over its free amount only if something keeps asking for pages for more than 200 hours in a month, for example a monitoring service or a crawler (`robots.txt` asks them not to). Awake the whole month: 477,000 vCPU seconds and 954,000 GiB seconds over the free amount, at 0.000024 and 0.000003 USD ([prices of East US 2](https://azure.microsoft.com/pricing/details/container-apps/), December 2026), about 14 USD. **Do not point an uptime monitor at the demo.**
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

**Behind the proxy.** The app takes the visitor's address from the last entry of `X-Forwarded-For`, [the one Container Apps adds](https://learn.microsoft.com/azure/container-apps/ingress-overview); a visitor can only invent the ones before it. The keys of the session cookies are in the database, so a restart signs nobody out.

**Limits.** They are in [`appsettings.Demo.json`](../src/StockPilot.Api/appsettings.Demo.json): per address, 300 reads and 30 changes a minute and 300 changes a day; for everybody, 200 documents, 200 lines in each and 20,000 movements until the data goes back; 64 KB per request. The counts per address are in the memory of the one replica, so they start again when it sleeps.

## Not tested on Azure yet

There was no account when this was written. The images and the permissions are tested in CI against SQL Server, and these are not tested anywhere:

- deploying `main.bicep`, and whether the roles given to GitHub are enough;
- the sign-in with managed identities and `CREATE USER ... TYPE = E`, which SQL Server on a PC does not accept;
- the real resume of the database: its time and its errors;
- the error of a month that ran out, whose number is not documented. The app looks for 42119 and for the words "monthly free amount"; if Azure sends something else, visitors see "this is taking longer than usual";
- that the visitor's address arrives as documented;
- the time to load the data, 17 s on a development machine and longer here, and to start the container.
