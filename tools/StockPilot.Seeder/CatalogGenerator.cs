using Bogus;

namespace StockPilot.Seeder;

internal sealed record ZoneRow(int ZoneId, string Code, string Name);

internal sealed record BranchRow(int BranchId, int ZoneId, BranchTemplate Template)
{
    public bool IsStore => !Template.IsDistributionCenter;
}

internal sealed record SupplierRow(int SupplierId, string Code, string Name, string Origin, int LeadTimeDays);

internal sealed record LineRow(int LineId, LineTemplate Template);

/// <param name="BaseDailyDemand">Average units sold per day by a store with DemandFactor 1. Not persisted.</param>
/// <param name="FirstDay">Index of the first day in the window the product is sold (after CreatedAt).</param>
/// <param name="DiscontinuedDay">Index of the day the product stops being replenished, for inactive products.</param>
internal sealed record ProductRow(
    int ProductId,
    string Sku,
    string Name,
    LineRow Line,
    SupplierRow Supplier,
    decimal UnitCost,
    DateTime CreatedAt,
    bool IsActive,
    double BaseDailyDemand,
    int FirstDay,
    int? DiscontinuedDay);

internal sealed record Catalog(
    IReadOnlyList<ZoneRow> Zones,
    IReadOnlyList<BranchRow> Branches,
    IReadOnlyList<SupplierRow> Suppliers,
    IReadOnlyList<LineRow> Lines,
    IReadOnlyList<ProductRow> Products);

/// <summary>Builds the catalog in memory. Same profile in, same catalog out.</summary>
internal static class CatalogGenerator
{
    private enum Tier
    {
        Economy,
        Standard,
        Premium,
    }

    private static readonly DateTime OldestProductDate = new(2016, 1, 4);

    private static readonly string[] ChineseCities = ["Ningbo", "Wenzhou", "Hangzhou", "Xiamen", "Qingdao", "Jinan", "Changzhou", "Foshan", "Taizhou", "Shiyan"];
    private static readonly string[] ChineseNames = ["Hengfeng", "Tianyu", "Jinrui", "Haoda", "Xinyuan", "Baolong", "Huatai", "Ruixiang", "Dongsheng", "Kaiyuan"];

    public static Catalog Generate(SeedProfile profile)
    {
        var faker = new Faker("en_US") { Random = new Randomizer(profile.Seed) };
        var mexicanFaker = new Faker("es_MX") { Random = new Randomizer(profile.Seed + 1) };
        var random = faker.Random;

        var zones = ReferenceData.Zones.Select((zone, index) => new ZoneRow(index + 1, zone.Code, zone.Name)).ToList();
        var branches = ReferenceData.Branches
            .Select((branch, index) => new BranchRow(index + 1, zones.Single(z => z.Code == branch.ZoneCode).ZoneId, branch))
            .ToList();

        var suppliers = GenerateSuppliers(profile.SupplierCount, faker, mexicanFaker);
        var lines = SelectLines(profile.LineCount);
        var products = GenerateProducts(profile, lines, suppliers, random);

        return new Catalog(zones, branches, suppliers, lines, products);
    }

    private static List<SupplierRow> GenerateSuppliers(int count, Faker faker, Faker mexicanFaker)
    {
        var random = faker.Random;
        var mexican = (int)Math.Round(count * 0.32);
        var chinese = (int)Math.Round(count * 0.28);
        var american = count - mexican - chinese;

        var origins = Enumerable.Repeat("MX", mexican)
            .Concat(Enumerable.Repeat("US", american))
            .Concat(Enumerable.Repeat("CN", chinese))
            .ToList();
        origins = random.Shuffle(origins).ToList();

        var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var suppliers = new List<SupplierRow>(count);
        for (var i = 0; i < count; i++)
        {
            var origin = origins[i];
            string name;
            do
            {
                name = origin switch
                {
                    "MX" => MexicanName(mexicanFaker),
                    "US" => AmericanName(faker),
                    _ => $"{random.ArrayElement(ChineseCities)} {random.ArrayElement(ChineseNames)} Auto Parts Co., Ltd.",
                };
            }
            while (!names.Add(name));

            var leadTimeDays = origin switch
            {
                "MX" => random.Int(3, 10),
                "US" => random.Int(10, 25),
                _ => random.Int(45, 90),
            };

            suppliers.Add(new SupplierRow(i + 1, $"SUP-{i + 1:000}", name, origin, leadTimeDays));
        }

        return suppliers;
    }

    private static string MexicanName(Faker faker)
    {
        var surname = faker.Name.LastName();
        var name = faker.Random.Int(0, 4) switch
        {
            0 => $"Refacciones {surname}",
            1 => $"Autopartes {surname} del Norte",
            2 => $"Grupo Industrial {surname}",
            3 => $"Frenos y Partes {surname}",
            _ => $"Diesel {surname} y Asociados",
        };
        return name + " S.A. de C.V.";
    }

    private static string AmericanName(Faker faker)
    {
        var surname = faker.Name.LastName();
        return faker.Random.Int(0, 4) switch
        {
            0 => $"{surname} Heavy Duty Supply",
            1 => $"{surname} Fleet Components",
            2 => $"{surname} & {faker.Name.LastName()} Truck Parts",
            3 => $"{surname} Diesel Distributors",
            _ => $"{surname} Brothers Manufacturing",
        };
    }

    /// <summary>Spreads a smaller profile across the whole list so it still covers fast, slow and seasonal lines.</summary>
    private static List<LineRow> SelectLines(int count)
    {
        var all = ReferenceData.Lines;
        if (count > all.Length)
        {
            throw new ArgumentOutOfRangeException(nameof(count), $"Only {all.Length} product lines are defined.");
        }

        var step = all.Length / count;
        return Enumerable.Range(0, count)
            .Select(i => new LineRow(i + 1, all[i * step]))
            .ToList();
    }

    private static List<ProductRow> GenerateProducts(SeedProfile profile, List<LineRow> lines, List<SupplierRow> suppliers, Randomizer random)
    {
        var countsPerLine = AllocateProductsPerLine(profile.ProductCount, lines);
        var drafts = new List<Func<int, ProductRow>>(profile.ProductCount);

        for (var lineIndex = 0; lineIndex < lines.Count; lineIndex++)
        {
            var line = lines[lineIndex];
            var lineSuppliers = PickLineSuppliers(lineIndex, suppliers, random);

            var combinations = (
                from item in line.Template.Items
                from spec in line.Template.Specs
                from tier in Enum.GetValues<Tier>()
                select (item, spec, tier)).ToList();

            if (countsPerLine[lineIndex] > combinations.Count)
            {
                throw new InvalidOperationException($"Line {line.Template.Code} cannot produce {countsPerLine[lineIndex]} distinct products.");
            }

            var skuNumbers = new HashSet<int>();
            foreach (var (item, spec, tier) in random.Shuffle(combinations).Take(countsPerLine[lineIndex]))
            {
                int skuNumber;
                do
                {
                    skuNumber = random.Int(10000, 99999);
                }
                while (!skuNumbers.Add(skuNumber));

                var supplier = random.Bool(0.6f) ? lineSuppliers[0] : random.ListItem(lineSuppliers);
                var unitCost = Math.Max(0.5m, Math.Round(item.BaseCost * TierCost(tier) * (decimal)random.Double(0.85, 1.2), 2));
                var demand = BaseDailyDemand(line.Template.Velocity, item.BaseCost, tier, random);

                var (createdAt, firstDay) = PickCreatedAt(profile, random);
                int? discontinuedDay = firstDay == 0 && random.Bool(0.03f)
                    ? random.Int(profile.Days / 6, profile.Days * 2 / 3)
                    : null;

                var sku = $"{line.Template.Code}-{skuNumber}";
                var name = $"{TierPrefix(tier)}{item.Name}, {spec}";

                // The product id is assigned after shuffling so ids are not grouped by line.
                drafts.Add(id => new ProductRow(id, sku, name, line, supplier, unitCost, createdAt, discontinuedDay is null, demand, firstDay, discontinuedDay));
            }
        }

        return random.Shuffle(drafts).Select((draft, index) => draft(index + 1)).ToList();
    }

    private static int[] AllocateProductsPerLine(int total, List<LineRow> lines)
    {
        // Fast-moving lines carry more SKUs. Largest-remainder rounding keeps the exact total.
        var weights = lines.Select(l => l.Template.Velocity switch
        {
            Velocity.Fast => 1.4,
            Velocity.Medium => 1.0,
            _ => 0.7,
        }).ToArray();

        var exact = weights.Select(w => total * w / weights.Sum()).ToArray();
        var counts = exact.Select(x => (int)Math.Floor(x)).ToArray();
        var remainder = total - counts.Sum();
        foreach (var index in exact.Select((x, i) => (Fraction: x - Math.Floor(x), Index: i))
                     .OrderByDescending(x => x.Fraction).ThenBy(x => x.Index)
                     .Take(remainder)
                     .Select(x => x.Index))
        {
            counts[index]++;
        }

        return counts;
    }

    /// <summary>Each line has a primary supplier (round-robin, so every supplier gets a line) plus one or two others.</summary>
    private static List<SupplierRow> PickLineSuppliers(int lineIndex, List<SupplierRow> suppliers, Randomizer random)
    {
        var primary = suppliers[lineIndex % suppliers.Count];
        var others = random.Shuffle(suppliers.Where(s => s != primary).ToList()).Take(random.Int(1, 2));
        return [primary, .. others];
    }

    private static double BaseDailyDemand(Velocity velocity, decimal baseCost, Tier tier, Randomizer random)
    {
        var velocityRate = velocity switch
        {
            Velocity.Fast => 0.30,
            Velocity.Medium => 0.10,
            _ => 0.03,
        };

        // Cheap items (seals, clamps, filters) sell more often than expensive ones (turbos, radiators).
        var costFactor = Math.Clamp(Math.Pow(40 / (double)baseCost, 0.35), 0.35, 2.5);
        var tierFactor = tier switch
        {
            Tier.Economy => 1.1,
            Tier.Standard => 1.0,
            _ => 0.7,
        };

        // Log-normal spread with mean 1 gives the long tail ABC analysis expects.
        const double sigma = 1.4;
        var spread = Math.Exp(sigma * Gaussian(random) - sigma * sigma / 2);

        return velocityRate * costFactor * tierFactor * spread;
    }

    private static (DateTime CreatedAt, int FirstDay) PickCreatedAt(SeedProfile profile, Randomizer random)
    {
        var firstDay = profile.FirstDay.ToDateTime(TimeOnly.MinValue);
        var timeOfDay = TimeSpan.FromMinutes(random.Int(8 * 60, 17 * 60));

        // About one product in ten is introduced during the window: created one day, stocked and sold from the next.
        if (random.Bool(0.1f))
        {
            var day = random.Int(1, (int)(profile.Days * 0.7));
            return (firstDay.AddDays(day - 1) + timeOfDay, day);
        }

        var span = (firstDay.AddDays(-30) - OldestProductDate).Days;
        return (OldestProductDate.AddDays(random.Int(0, span)) + timeOfDay, 0);
    }

    private static decimal TierCost(Tier tier) => tier switch
    {
        Tier.Economy => 0.72m,
        Tier.Standard => 1.0m,
        _ => 1.38m,
    };

    private static string TierPrefix(Tier tier) => tier switch
    {
        Tier.Economy => "Economy ",
        Tier.Standard => "",
        _ => "Premium ",
    };

    private static double Gaussian(Randomizer random)
    {
        // Box-Muller transform.
        var u1 = 1.0 - random.Double();
        var u2 = random.Double();
        return Math.Sqrt(-2.0 * Math.Log(u1)) * Math.Cos(2.0 * Math.PI * u2);
    }
}
