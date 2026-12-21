using StockPilot.Api.Tests.Infrastructure;

namespace StockPilot.Api.Tests.Analytics;

/// <summary>
/// The ABC and replenishment tests share this collection, so its classes run one after another.
/// </summary>
[CollectionDefinition(Name)]
public sealed class AnalyticsCollection : ICollectionFixture<AnalyticsFixture>
{
    public const string Name = "Analytics";
}

/// <summary>
/// A database of its own for the ABC and replenishment tests, seeded like the shared one, with an API host on top.
/// </summary>
/// <remarks>
/// Hand-made scenarios need their own zones, branches, lines and products. Added to the shared database they would
/// change the catalog counts other test classes assert on, and recalculations rewrite whole tables that other
/// features' tests may fill by hand. A separate database keeps both sides independent.
/// </remarks>
public sealed class AnalyticsFixture : SeededApiFixture;
