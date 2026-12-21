namespace StockPilot.Seeder;

/// <summary>
/// Size and time window of a generated dataset. Every value is fixed so a profile always
/// produces the same data. The window ends on <see cref="LastDay"/> regardless of today's date.
/// </summary>
public sealed record SeedProfile(
    string Name,
    int Seed,
    int LineCount,
    int SupplierCount,
    int ProductCount,
    int Days,
    DateOnly LastDay)
{
    /// <summary>~2,000 products and two years of daily history. Used for local development and demos.</summary>
    public static SeedProfile Full { get; } = new("full", Seed: 20241201, LineCount: 40, SupplierCount: 25, ProductCount: 2000, Days: 730, LastDay: new DateOnly(2026, 11, 30));

    /// <summary>A few dozen products and four months of history. Loads in about a second; used by the tests.</summary>
    public static SeedProfile Small { get; } = new("small", Seed: 20241201, LineCount: 10, SupplierCount: 6, ProductCount: 60, Days: 120, LastDay: new DateOnly(2026, 11, 30));

    public DateOnly FirstDay => LastDay.AddDays(-(Days - 1));

    public static SeedProfile Parse(string name) => name.ToLowerInvariant() switch
    {
        "full" => Full,
        "small" => Small,
        _ => throw new ArgumentException($"Unknown seed profile '{name}'. Use 'full' or 'small'.", nameof(name)),
    };
}
