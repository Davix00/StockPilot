using Dapper;
using StockPilot.Api.Tests.Infrastructure;
using StockPilot.Database;

namespace StockPilot.Api.Tests.Schema;

/// <summary>
/// The migrations as every fixture applies them: the seeder creates an empty database, then runs every script.
/// </summary>
public sealed class MigrationTests(ApiFixture fixture)
{
    private const string ScriptPrefix = "StockPilot.Database.Scripts.";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Every_script_is_applied_once_in_file_name_order()
    {
        var embedded = typeof(DatabaseMigrator).Assembly.GetManifestResourceNames()
            .Where(name => name.StartsWith(ScriptPrefix, StringComparison.Ordinal))
            .Order(StringComparer.Ordinal)
            .ToList();

        var applied = await AppliedScriptsAsync();

        Assert.True(embedded.Count >= 18, $"Only {embedded.Count} scripts are embedded.");
        Assert.Equal(embedded, applied);
    }

    [Fact]
    public async Task Migrating_an_up_to_date_database_applies_nothing()
    {
        var before = await AppliedScriptsAsync();

        DatabaseMigrator.Migrate(fixture.ConnectionString);

        Assert.Equal(before, await AppliedScriptsAsync());
    }

    [Fact]
    public async Task PurchaseTarget_SuggestedQty_has_the_definition_Replenishment_and_Purchase_orders_agreed_on()
    {
        // Scripts 3001 and 4001 carry the same guarded ALTER TABLE: the first one adds the column, the second does nothing.
        const string sql = """
            SELECT t.name AS TypeName,
                   c.is_nullable AS IsNullable,
                   dc.name AS DefaultName,
                   dc.definition AS DefaultDefinition,
                   (SELECT STRING_AGG(cc.name, ',')
                    FROM sys.check_constraints AS cc
                    WHERE cc.parent_object_id = c.object_id AND cc.parent_column_id = c.column_id) AS CheckNames
            FROM sys.columns AS c
            JOIN sys.types AS t ON t.user_type_id = c.user_type_id
            LEFT JOIN sys.default_constraints AS dc ON dc.object_id = c.default_object_id
            WHERE c.object_id = OBJECT_ID('dbo.PurchaseTarget')
              AND c.name = 'SuggestedQty';
            """;

        await using var connection = await fixture.OpenConnectionAsync();
        var column = await connection.QuerySingleAsync<(string TypeName, bool IsNullable, string DefaultName, string DefaultDefinition, string CheckNames)>(
            new CommandDefinition(sql, cancellationToken: Ct));

        Assert.Equal(("int", false, "DF_PurchaseTarget_SuggestedQty", "((0))", "CK_PurchaseTarget_SuggestedQty"), column);
    }

    private async Task<List<string>> AppliedScriptsAsync()
    {
        await using var connection = await fixture.OpenConnectionAsync();
        return (await connection.QueryAsync<string>(new CommandDefinition(
            "SELECT ScriptName FROM dbo.SchemaVersions ORDER BY Id;", cancellationToken: Ct))).AsList();
    }
}
