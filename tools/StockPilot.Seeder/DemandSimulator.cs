namespace StockPilot.Seeder;

internal enum MovementType : byte
{
    Receipt = 1,
    Sale = 2,
    TransferOut = 3,
    TransferIn = 4,
    Adjustment = 5,
}

internal readonly record struct MovementRow(
    long MovementId,
    int BranchId,
    int ProductId,
    MovementType Type,
    int Qty,
    DateTime OccurredAt,
    string? Reference);

internal readonly record struct StockoutRow(int ProductId, int BranchId, DateTime StockoutDate);

internal readonly record struct StockRow(int BranchId, int ProductId, int OnHand, DateTime UpdatedAt);

/// <summary>Rows produced by the simulation, flushed to SQL Server in batches by the caller.</summary>
internal sealed class SimulationOutput
{
    private long _nextMovementId = 1;

    public List<MovementRow> Movements { get; } = [];

    public List<StockoutRow> Stockouts { get; } = [];

    public List<StockRow> Stock { get; } = [];

    public void AddMovement(int branchId, int productId, MovementType type, int qty, DateTime occurredAt, string? reference) =>
        Movements.Add(new MovementRow(_nextMovementId++, branchId, productId, type, qty, occurredAt, reference));
}

/// <summary>
/// Simulates two years of daily trading for every (store, product) pair:
/// demand with weekly and yearly seasonality, holidays, fleet-order spikes and slow growth;
/// replenishment with a reorder point and occasional supply disruptions, which is where stockouts come from.
/// The distribution center only receives its opening stock; transfers are left to the Inventory feature.
/// </summary>
/// <remarks>
/// Movements are emitted in (ProductId, BranchId, OccurredAt) order with sequential ids, so both the
/// clustered key and the main nonclustered index of InventoryMovement are loaded in order.
/// </remarks>
internal sealed class DemandSimulator
{
    public const string OpeningReference = "OPENING-BALANCE";
    public const string NewItemReference = "NEW-ITEM-STOCKING";
    public const string ReplenishmentReference = "DC-REPLENISHMENT";
    public const string CycleCountReference = "CYCLE-COUNT";

    private const double SpikeChance = 0.001;
    private const double AdjustmentChance = 0.0004;
    private const int MinShelfQty = 2;

    private static readonly TimeSpan OpeningTime = TimeSpan.FromHours(6);
    private static readonly TimeSpan ReceiptTime = TimeSpan.FromHours(7.5);
    private static readonly TimeSpan AdjustmentTime = TimeSpan.FromHours(12);
    private static readonly TimeSpan SalesTime = TimeSpan.FromHours(18);

    // Units bought per customer visit: mostly singles, some pairs and axle sets.
    private static readonly (int Units, double Probability)[] BasketSizes = [(1, 0.70), (2, 0.18), (4, 0.08), (6, 0.04)];
    private static readonly double MeanBasketSize = BasketSizes.Sum(b => b.Units * b.Probability);

    private readonly SeedProfile _profile;
    private readonly DateTime _firstDay;
    private readonly double _averageCalendarFactor;
    private readonly double _storeDemandFactorTotal;
    private readonly Dictionary<LineRow, double[]> _lineDayFactors;

    public DemandSimulator(SeedProfile profile, Catalog catalog)
    {
        _profile = profile;
        _firstDay = profile.FirstDay.ToDateTime(TimeOnly.MinValue);

        var calendar = BuildCalendar();
        _averageCalendarFactor = calendar.Average();
        _storeDemandFactorTotal = catalog.Branches.Sum(b => b.Template.DemandFactor);

        var eventRandom = new Random(profile.Seed + 2);
        var coldSnaps = PickEventDays(eventRandom, months: [12, 1, 2], length: 5);
        var heatWaves = PickEventDays(eventRandom, months: [7, 8], length: 10);

        _lineDayFactors = catalog.Lines.ToDictionary(
            line => line,
            line => BuildLineFactors(line.Template, calendar, coldSnaps, heatWaves));
    }

    public void SimulateProduct(ProductRow product, IReadOnlyList<BranchRow> branches, SimulationOutput output)
    {
        // One generator per product keeps products independent of each other and of the catalog generator.
        var random = new Random(unchecked((_profile.Seed * 7919) ^ (product.ProductId * 104729)));

        foreach (var branch in branches)
        {
            if (branch.IsStore)
            {
                SimulateStore(product, branch, random, output);
            }
            else
            {
                StockDistributionCenter(product, branch, random, output);
            }
        }
    }

    private void StockDistributionCenter(ProductRow product, BranchRow branch, Random random, SimulationOutput output)
    {
        var chainDailyDemand = product.BaseDailyDemand * _storeDemandFactorTotal * _averageCalendarFactor;
        var qty = Math.Max(2, (int)Math.Ceiling(chainDailyDemand * random.Next(30, 61)));
        var receivedAt = DayToDate(product.FirstDay) + OpeningTime;

        output.AddMovement(branch.BranchId, product.ProductId, MovementType.Receipt, qty, receivedAt, OpeningReferenceFor(product));
        output.Stock.Add(new StockRow(branch.BranchId, product.ProductId, qty, receivedAt));
    }

    private void SimulateStore(ProductRow product, BranchRow branch, Random random, SimulationOutput output)
    {
        var factors = _lineDayFactors[product.Line];
        var dailyDemand = product.BaseDailyDemand * branch.Template.DemandFactor;

        // The store plans with average demand and ignores seasonality, so peak seasons cause some stockouts.
        var expectedDemand = dailyDemand * _averageCalendarFactor;
        var leadDays = branch.Template.ReplenishmentDays;
        var safetyDays = random.Next(4, 11);
        var cycleDays = random.Next(14, 36);
        var minOrderQty = product.UnitCost switch
        {
            < 15m => 6,
            < 60m => 2,
            _ => 1,
        };
        // Even slow movers keep a couple of units on the shelf.
        var reorderPoint = Math.Max(MinShelfQty, (int)Math.Ceiling(expectedDemand * (leadDays + safetyDays)));
        var orderUpTo = reorderPoint + Math.Max(minOrderQty, (int)Math.Ceiling(expectedDemand * cycleDays));
        var disruptionChance = product.Supplier.Origin switch
        {
            "CN" => 0.06,
            "MX" => 0.025,
            _ => 0.015,
        };

        var onHand = orderUpTo;
        var lastMovementAt = DayToDate(product.FirstDay) + OpeningTime;
        output.AddMovement(branch.BranchId, product.ProductId, MovementType.Receipt, onHand, lastMovementAt, OpeningReferenceFor(product));

        var pendingQty = 0;
        var pendingDay = -1;

        for (var day = product.FirstDay; day < _profile.Days; day++)
        {
            var date = DayToDate(day);
            var discontinued = product.DiscontinuedDay is { } discontinuedDay && day >= discontinuedDay;

            if (day == pendingDay)
            {
                onHand += pendingQty;
                lastMovementAt = date + ReceiptTime;
                output.AddMovement(branch.BranchId, product.ProductId, MovementType.Receipt, pendingQty, lastMovementAt, ReplenishmentReference);
                pendingDay = -1;
            }

            if (onHand == 0)
            {
                // A discontinued product that sold out is no longer carried, so it is not a stockout.
                if (!discontinued)
                {
                    output.Stockouts.Add(new StockoutRow(product.ProductId, branch.BranchId, date));
                }
            }
            else
            {
                if (random.NextDouble() < AdjustmentChance)
                {
                    // Cycle counts mostly find shrinkage, occasionally a unit that was not on the books.
                    var qty = random.NextDouble() < 0.8 ? -Math.Min(onHand, random.Next(1, 3)) : 1;
                    onHand += qty;
                    lastMovementAt = date + AdjustmentTime;
                    output.AddMovement(branch.BranchId, product.ProductId, MovementType.Adjustment, qty, lastMovementAt, CycleCountReference);
                }

                var demand = Demand(random, dailyDemand * factors[day] * (discontinued ? 0.4 : 1.0));
                if (factors[day] > 0 && random.NextDouble() < SpikeChance)
                {
                    // A fleet customer orders well above normal daily volume.
                    demand += Math.Max(2, (int)Math.Round(expectedDemand * random.Next(5, 16)));
                }

                var sold = Math.Min(demand, onHand);
                if (sold > 0)
                {
                    onHand -= sold;
                    lastMovementAt = date + SalesTime;
                    output.AddMovement(branch.BranchId, product.ProductId, MovementType.Sale, -sold, lastMovementAt, null);
                }
            }

            if (!discontinued && pendingDay < 0 && onHand <= reorderPoint)
            {
                // Now and then the DC is short (late container, supplier backorder) and the order arrives weeks late.
                var delayDays = random.NextDouble() < disruptionChance ? random.Next(5, 31) : 0;
                pendingDay = day + leadDays + delayDays;
                pendingQty = Math.Max(minOrderQty, orderUpTo - onHand);
            }
        }

        output.Stock.Add(new StockRow(branch.BranchId, product.ProductId, onHand, lastMovementAt));
    }

    private static string OpeningReferenceFor(ProductRow product) =>
        product.FirstDay == 0 ? OpeningReference : NewItemReference;

    private static int Demand(Random random, double units)
    {
        if (units <= 0)
        {
            return 0;
        }

        var customers = Poisson(random, units / MeanBasketSize);
        var total = 0;
        for (var i = 0; i < customers; i++)
        {
            total += BasketSize(random);
        }

        return total;
    }

    private static int BasketSize(Random random)
    {
        var roll = random.NextDouble();
        foreach (var (units, probability) in BasketSizes)
        {
            roll -= probability;
            if (roll < 0)
            {
                return units;
            }
        }

        return BasketSizes[^1].Units;
    }

    private static int Poisson(Random random, double mean)
    {
        if (mean < 30)
        {
            // Knuth's method; fast for the small means typical of a single store and product.
            var limit = Math.Exp(-mean);
            var k = 0;
            var p = random.NextDouble();
            while (p > limit)
            {
                k++;
                p *= random.NextDouble();
            }

            return k;
        }

        // Normal approximation for large means.
        var u1 = 1.0 - random.NextDouble();
        var u2 = random.NextDouble();
        var gaussian = Math.Sqrt(-2.0 * Math.Log(u1)) * Math.Cos(2.0 * Math.PI * u2);
        return Math.Max(0, (int)Math.Round(mean + Math.Sqrt(mean) * gaussian));
    }

    private DateTime DayToDate(int day) => _firstDay.AddDays(day);

    /// <summary>Per-day factor shared by all lines: weekday pattern, store holidays and ~6% yearly growth.</summary>
    private double[] BuildCalendar()
    {
        var factors = new double[_profile.Days];
        for (var day = 0; day < factors.Length; day++)
        {
            var date = DayToDate(day);
            var weekday = date.DayOfWeek switch
            {
                DayOfWeek.Monday => 1.12,
                DayOfWeek.Tuesday => 1.08,
                DayOfWeek.Wednesday => 1.05,
                DayOfWeek.Thursday => 1.04,
                DayOfWeek.Friday => 1.00,
                DayOfWeek.Saturday => 0.55,
                _ => 0.12,
            };

            var growth = 1.0 + 0.06 * (date - new DateTime(2024, 1, 1)).TotalDays / 365.0;
            factors[day] = IsHoliday(date) ? 0 : weekday * growth;
        }

        return factors;
    }

    private double[] BuildLineFactors(LineTemplate line, double[] calendar, HashSet<int> coldSnaps, HashSet<int> heatWaves)
    {
        var peakDayOfYear = line.Season switch
        {
            Season.Winter => 15,
            Season.Spring => 110,
            Season.Summer => 201,
            _ => 0,
        };

        var factors = new double[calendar.Length];
        for (var day = 0; day < factors.Length; day++)
        {
            var seasonal = line.Season == Season.None
                ? 1.0
                : 1.0 + line.SeasonStrength * Math.Cos(2 * Math.PI * (DayToDate(day).DayOfYear - peakDayOfYear) / 365.25);

            // Chain-wide weather events: a cold snap kills batteries, a heat wave cooks cooling systems.
            if (line.Season == Season.Winter && coldSnaps.Contains(day))
            {
                seasonal *= 2.0;
            }
            else if (line.Season == Season.Summer && heatWaves.Contains(day))
            {
                seasonal *= 1.5;
            }

            factors[day] = calendar[day] * seasonal;
        }

        return factors;
    }

    /// <summary>Picks one event window of <paramref name="length"/> days per season (December counts toward the next winter).</summary>
    private HashSet<int> PickEventDays(Random random, int[] months, int length)
    {
        var seasons = Enumerable.Range(0, _profile.Days)
            .Where(day => months.Contains(DayToDate(day).Month))
            .GroupBy(day => SeasonYear(DayToDate(day)))
            .OrderBy(season => season.Key);

        var days = new HashSet<int>();
        foreach (var season in seasons)
        {
            var candidates = season.ToList();
            if (candidates.Count > length)
            {
                days.UnionWith(candidates.GetRange(random.Next(0, candidates.Count - length), length));
            }
        }

        return days;
    }

    private static int SeasonYear(DateTime date) => date.Month == 12 ? date.Year + 1 : date.Year;

    private static bool IsHoliday(DateTime date) =>
        (date.Month, date.Day) is (1, 1) or (7, 4) or (12, 25) || IsThanksgiving(date);

    private static bool IsThanksgiving(DateTime date) =>
        date is { Month: 11, DayOfWeek: DayOfWeek.Thursday } && (date.Day - 1) / 7 == 3;
}
