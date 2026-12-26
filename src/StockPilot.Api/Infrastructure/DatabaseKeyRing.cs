using System.Xml.Linq;
using Dapper;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.DataProtection.KeyManagement;
using Microsoft.AspNetCore.DataProtection.Repositories;
using Microsoft.Extensions.Options;
using StockPilot.Database;

namespace StockPilot.Api.Infrastructure;

/// <summary>
/// Keeps the keys that protect the session cookies in dbo.DataProtectionKey, for hosts whose disk does not survive a
/// restart. Off unless <c>DataProtection:InDatabase</c> is true: elsewhere the default folder of the user is enough.
/// </summary>
public sealed class DatabaseKeyRing(SqlConnectionFactory db, DatabaseGate gate) : IXmlRepository
{
    public const string EnabledKey = "DataProtection:InDatabase";

    public IReadOnlyCollection<XElement> GetAllElements()
    {
        // The framework also loads the keys at startup, before any request. That must neither wake the database nor
        // make the start wait for it; the framework logs the failure and loads them with the first cookie.
        if (!gate.HasOpened)
        {
            throw new InvalidOperationException("The database has not been used yet; the keys are read with the first session.");
        }

        using var connection = DatabaseConnections.Create(db.ConnectionString);
        return connection.Query<string>("SELECT Xml FROM dbo.DataProtectionKey ORDER BY DataProtectionKeyId;").Select(XElement.Parse).ToList();
    }

    public void StoreElement(XElement element, string friendlyName)
    {
        using var connection = DatabaseConnections.Create(db.ConnectionString);
        connection.Execute(
            "INSERT dbo.DataProtectionKey (FriendlyName, Xml) VALUES (@friendlyName, @xml);",
            new { friendlyName, xml = element.ToString(SaveOptions.DisableFormatting) });
    }
}

public static class DatabaseKeyRingSetup
{
    public static IServiceCollection AddDatabaseKeyRing(this IServiceCollection services)
    {
        services.AddSingleton<DatabaseKeyRing>();
        services.AddDataProtection();
        services.AddOptions<KeyManagementOptions>().Configure<IServiceProvider, IConfiguration>((options, provider, configuration) =>
        {
            if (configuration.GetValue<bool>(DatabaseKeyRing.EnabledKey))
            {
                options.XmlRepository = provider.GetRequiredService<DatabaseKeyRing>();
            }
        });
        // By default the name is the folder of the application, and another folder could not read the cookies.
        services.AddOptions<DataProtectionOptions>().Configure<IConfiguration>((options, configuration) =>
        {
            if (configuration.GetValue<bool>(DatabaseKeyRing.EnabledKey))
            {
                options.ApplicationDiscriminator = "StockPilot";
            }
        });
        return services;
    }
}
