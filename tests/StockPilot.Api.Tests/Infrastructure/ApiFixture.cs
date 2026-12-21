using StockPilot.Api.Tests.Infrastructure;

[assembly: AssemblyFixture(typeof(ApiFixture))]

namespace StockPilot.Api.Tests.Infrastructure;

/// <summary>
/// The shared, read-only database: the Catalog and hosting tests and the invariants of the seeded data run on it.
/// Tests that write use a fixture of their own (see <see cref="SeededApiFixture"/>), so the seeded rows here never
/// change during a run.
/// </summary>
public sealed class ApiFixture : SeededApiFixture;
