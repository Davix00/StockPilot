using System.Globalization;
using System.Text.Json;
using Dapper;
using StockPilot.Api.Tests.Infrastructure;

namespace StockPilot.Api.Tests.Lists;

/// <summary>
/// The sorting and the filters of every column of every list, against the same list read whole and then sorted and
/// filtered here.
/// </summary>
public sealed class ListColumnsTests(ListFixture fixture) : IClassFixture<ListFixture>
{
    // Columns that look in two parts, and where the row shows them. The second part of some is not in the response.
    private static readonly Dictionary<string, string[]> Composite = new()
    {
        ["product"] = ["sku", "productName", "name"],
        ["supplier"] = ["supplierCode", "code", "supplierName", "name"],
        ["branch"] = ["branchCode"],
        ["source"] = ["fromBranchName"],
        ["destination"] = ["toBranchName"],
    };

    private readonly HttpClient _client = fixture.CreateClient();

    public static TheoryData<string> Lists => [.. ListFixture.Cases.Keys];

    [Theory]
    [MemberData(nameof(Lists))]
    public void Every_property_of_the_items_is_a_column(string name)
    {
        var list = ListFixture.Cases[name];
        var properties = list.Item.GetProperties().Select(property => JsonNamingPolicy.CamelCase.ConvertName(property.Name));
        string[] onlyOfBranches = name == "abc-zones" ? ["branchId", "branchCode", "zoneAbcClass"] : [];

        Assert.Equal(
            properties.Except(onlyOfBranches).Order(),
            list.Columns.Columns.Select(column => column.Field).Where(field => !Composite.ContainsKey(field)).Order());
    }

    [Theory]
    [MemberData(nameof(Lists))]
    public async Task Every_column_sorts_both_ways_and_the_pages_hold_each_row_once(string name)
    {
        var list = ListFixture.Cases[name];
        var all = (await ListFixture.GetAllAsync(_client, list, "")).Select(row => ListFixture.KeyOf(list, row)).Order().ToList();
        Assert.True(all.Count > 1, "The list needs rows.");
        await using var connection = await fixture.OpenConnectionAsync();

        await Parallel.ForEachAsync(
            list.Columns.Columns.SelectMany(column => new[] { (Column: column, Prefix: ""), (Column: column, Prefix: "-") }),
            new ParallelOptions { MaxDegreeOfParallelism = 4, CancellationToken = TestContext.Current.CancellationToken },
            async (sort, _) =>
            {
                var rows = await ListFixture.GetAllAsync(_client, list, $"sort={sort.Prefix}{sort.Column.Field}", pageSize: Math.Max(7, all.Count / 4));
                Assert.Equal(all, rows.Select(row => ListFixture.KeyOf(list, row)).Order());

                var values = rows.Select(row => Value(row, sort.Column.Field)).ToList();
                var filled = values.TakeWhile(value => value is not null).ToList();
                Assert.All(values.Skip(filled.Count), Assert.Null);
                Assert.True(await IsSortedAsync(filled!, sort.Column.Kind, sort.Prefix == "-"), $"{name} is not sorted by {sort.Prefix}{sort.Column.Field}.");
            });
    }

    [Theory]
    [MemberData(nameof(Lists))]
    public async Task Every_column_filters_and_the_total_counts_the_filtered_rows(string name)
    {
        var list = ListFixture.Cases[name];
        var all = await ListFixture.GetAllAsync(_client, list, "");

        await Parallel.ForEachAsync(
            list.Columns.Columns, new ParallelOptions { MaxDegreeOfParallelism = 4, CancellationToken = TestContext.Current.CancellationToken }, async (column, _) =>
        {
            var samples = all.Select(row => Value(row, column.Field)).OfType<string>().Distinct().ToList();
            if (samples.Count == 0)
            {
                Assert.Empty((await ListFixture.GetAsync(_client, $"{list.Path}f.{column.Field}={(column.Kind is "date" ? "2026" : "1")}")).Items);
                return;
            }

            var sample = samples[samples.Count / 2];
            foreach (var (filter, keeps) in FiltersOf(column.Kind, sample, IsPercent(column.Field)))
            {
                var rows = await ListFixture.GetAllAsync(_client, list, $"f.{column.Field}={Uri.EscapeDataString(filter)}");

                var expected = all.Where(row => Value(row, column.Field) is { } value && keeps(value)).Select(row => ListFixture.KeyOf(list, row)).ToHashSet();
                var found = rows.Select(row => ListFixture.KeyOf(list, row)).ToHashSet();
                if (Composite.ContainsKey(column.Field))
                {
                    // It may also match by the part that the response does not show.
                    Assert.True(expected.IsSubsetOf(found), $"{name}: f.{column.Field}={filter} loses rows.");
                }
                else
                {
                    Assert.True(expected.SetEquals(found), $"{name}: f.{column.Field}={filter} finds {found.Count} rows, not {expected.Count}.");
                }

                Assert.NotEmpty(found);
            }
        });
    }

    private static bool IsPercent(string field) => field is "cumulativeShare" or "targetProgress";

    /// <summary>What a column shows of a row, as text; null when it has no value.</summary>
    private static string? Value(JsonElement row, string field)
    {
        var property = Composite.TryGetValue(field, out var parts) && !row.TryGetProperty(field, out _)
            ? parts.First(part => row.TryGetProperty(part, out _))
            : field;
        var value = row.GetProperty(property);
        return value.ValueKind == JsonValueKind.Null ? null : value.ToString();
    }

    private static decimal Number(string value) => decimal.Parse(value, NumberStyles.Number, CultureInfo.InvariantCulture);

    private static DateTimeOffset Moment(string value) => DateTimeOffset.Parse(value, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal);

    private static IEnumerable<(string Filter, Func<string, bool> Keeps)> FiltersOf(string kind, string sample, bool isPercent)
    {
        switch (kind)
        {
            case "text":
                var piece = sample.Length > 4 ? sample[1..^1].Trim() : sample;
                yield return (piece.ToUpperInvariant(), value => piece.Split(' ').All(word => value.Contains(word, StringComparison.OrdinalIgnoreCase)));
                yield return (string.Join(' ', sample.Split(' ').Reverse()), value => sample.Split(' ').All(word => value.Contains(word, StringComparison.OrdinalIgnoreCase)));
                break;

            case "number":
                var scale = isPercent ? 100 : 1;
                var number = Number(sample) * scale;
                var text = Plain(number);
                yield return (text, value => Exact(value).Contains(text, StringComparison.Ordinal) || Rounded(value, Decimals(text)).Contains(text, StringComparison.Ordinal));
                var whole = Plain(Math.Round(number, 0, MidpointRounding.AwayFromZero));
                yield return (whole, value => Exact(value).Contains(whole, StringComparison.Ordinal) || Rounded(value, 0).Contains(whole, StringComparison.Ordinal));
                yield return ($"={text}", value => Math.Round(Number(value) * scale, Decimals(text), MidpointRounding.AwayFromZero) == number);
                yield return ($"= {whole}", value => Rounded(value, 0) == whole);
                yield return ($">={text}", value => Number(value) * scale >= number);
                yield return ($"<= {text}", value => Number(value) * scale <= number);
                yield return ($"{Plain(number - 1)}..{text}", value => Number(value) * scale >= number - 1 && Number(value) * scale <= number);
                break;

                string Exact(string value) => Plain(Number(value) * scale);
                string Rounded(string value, int decimals) => Plain(Math.Round(Number(value) * scale, decimals, MidpointRounding.AwayFromZero));

            case "date":
                var day = Moment(sample).UtcDateTime.Date;
                yield return ($"{day:yyyy}", value => Moment(value).Year == day.Year);
                yield return ($"{day:yyyy-MM}", value => Moment(value).UtcDateTime.ToString("yyyy-MM", CultureInfo.InvariantCulture) == $"{day:yyyy-MM}");
                yield return ($"{day:yyyy-MM-dd}", value => Moment(value).UtcDateTime.Date == day);
                yield return ($">={day:yyyy-MM-dd}", value => Moment(value).UtcDateTime.Date >= day);
                yield return ($"<={day:yyyy-MM-dd}", value => Moment(value).UtcDateTime.Date <= day);
                yield return ($"{day:yyyy-MM}..{day:yyyy-MM-dd}", value => Moment(value).UtcDateTime.Date >= day.AddDays(1 - day.Day) && Moment(value).UtcDateTime.Date <= day);
                break;

            default:
                yield return (sample.ToLowerInvariant(), value => value == sample);
                break;
        }
    }

    private static string Plain(decimal number) => number.ToString("0.####", CultureInfo.InvariantCulture);

    private static int Decimals(string number) => number.IndexOf('.', StringComparison.Ordinal) is >= 0 and var point ? number.Length - point - 1 : 0;

    private async Task<bool> IsSortedAsync(List<string> values, string kind, bool descending)
    {
        if (kind == "code")
        {
            // Codes sort in the order of the process, not of the alphabet: it is enough that equal ones are together.
            return values.Where((value, index) => index == 0 || values[index - 1] != value).Distinct().Count()
                == values.Where((value, index) => index == 0 || values[index - 1] != value).Count();
        }

        if (kind == "text")
        {
            // Only SQL Server knows the order of its collation.
            await using var connection = await fixture.OpenConnectionAsync();
            return await connection.ExecuteScalarAsync<int>($"""
                SELECT COUNT(*)
                FROM (SELECT v.value, LAG(v.value) OVER (ORDER BY CAST(v.[key] AS int)) AS Previous FROM OPENJSON(@Json) AS v) AS pair
                WHERE pair.Previous COLLATE Latin1_General_100_CI_AI {(descending ? "<" : ">")} pair.value COLLATE Latin1_General_100_CI_AI;
                """, new { Json = JsonSerializer.Serialize(values) }) == 0;
        }

        var keys = values.Select(value => kind == "number" ? Number(value) : Moment(value).UtcTicks).ToList();
        return keys.SequenceEqual(descending ? keys.OrderDescending() : keys.Order());
    }
}
