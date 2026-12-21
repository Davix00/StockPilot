using StockPilot.Api.Tests.Infrastructure;
using StockPilot.Api.Tests.PurchaseOrders;

[assembly: AssemblyFixture(typeof(PurchaseOrderFixture))]

namespace StockPilot.Api.Tests.PurchaseOrders;

/// <summary>
/// A database of its own for the purchase order tests. They write purchase targets by hand, receive goods (stock
/// and ledger changes) and post movements, which must not race the read-only assertions on the shared database
/// (stock equals the ledger at every branch). Inside this database each test class keeps to its own store branch.
/// </summary>
public sealed class PurchaseOrderFixture : SeededApiFixture;
