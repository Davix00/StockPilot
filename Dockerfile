# Two images from one file:
#   docker build --target app   .   the API and the web app
#   docker build --target tools .   the seeder and the migrations, run once per deployment
# Both run as the non-root user of the base image and have no shell.

FROM node:22-alpine AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
RUN npm run build

FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /source
COPY global.json Directory.Build.props Directory.Packages.props ./
COPY src/StockPilot.Api/StockPilot.Api.csproj src/StockPilot.Api/
COPY src/StockPilot.Database/StockPilot.Database.csproj src/StockPilot.Database/
COPY tools/StockPilot.Seeder/StockPilot.Seeder.csproj tools/StockPilot.Seeder/
RUN dotnet restore src/StockPilot.Api -r linux-x64 -p:PublishReadyToRun=true \
 && dotnet restore tools/StockPilot.Seeder -r linux-x64
COPY src/ src/
COPY tools/ tools/
# ReadyToRun compiles ahead of time: the container starts from zero for the first visitor, on a quarter of a CPU.
RUN dotnet publish src/StockPilot.Api -c Release -r linux-x64 --no-restore --self-contained false -p:PublishReadyToRun=true -o /out/app \
 && dotnet publish tools/StockPilot.Seeder -c Release -r linux-x64 --no-restore --self-contained false -o /out/tools

# "extra" has ICU, which SqlClient needs.
FROM mcr.microsoft.com/dotnet/runtime:10.0-noble-chiseled-extra AS tools
WORKDIR /app
COPY --from=build /out/tools ./
USER $APP_UID
ENTRYPOINT ["dotnet", "StockPilot.Seeder.dll"]

FROM mcr.microsoft.com/dotnet/aspnet:10.0-noble-chiseled-extra AS app
WORKDIR /app
COPY --from=build /out/app ./
COPY --from=web /web/dist ./wwwroot/
ENV ASPNETCORE_ENVIRONMENT=Demo
USER $APP_UID
EXPOSE 8080
ENTRYPOINT ["dotnet", "StockPilot.Api.dll"]
