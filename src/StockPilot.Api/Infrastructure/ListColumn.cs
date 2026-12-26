using System.Data;
using System.Globalization;
using System.Text.RegularExpressions;
using Dapper;

namespace StockPilot.Api.Infrastructure;

/// <summary>
/// One column a list can be sorted and filtered by. <see cref="Field"/> is the name the client uses and the SQL is
/// written here, by us: what the client sends only picks a column and travels as a parameter.
/// </summary>
public abstract partial class ListColumn(string field, bool nullable)
{
    /// <summary>
    /// Ignores case and accents. Named in every comparison, so the answer does not depend on the collation of the
    /// server or of the database.
    /// </summary>
    protected const string Collation = "COLLATE Latin1_General_100_CI_AI";

    public string Field { get; } = field;

    /// <summary>text, number, date or code: how its filter is written.</summary>
    public abstract string Kind { get; }

    /// <summary>One sentence for the OpenAPI document.</summary>
    public abstract string FilterHelp { get; }

    /// <summary>What the rows are sorted by, in order. All of them take the direction of the sort.</summary>
    protected abstract IReadOnlyList<string> SortSql { get; }

    /// <summary>Every piece of SQL the column may add to a query, to know which joins it needs.</summary>
    public abstract IEnumerable<string> Sql { get; }

    /// <summary>
    /// The condition of a filter, or null when it cannot be read. An empty condition keeps every row.
    /// </summary>
    public abstract string? Filter(string text, ListParameters parameters);

    /// <summary>Rows without a value go last in both directions.</summary>
    public IEnumerable<(string Sql, bool Descending)> Sort(bool descending)
    {
        if (nullable)
        {
            yield return ($"CASE WHEN {SortSql[0]} IS NULL THEN 1 ELSE 0 END", false);
        }

        foreach (var sql in SortSql)
        {
            yield return (sql, descending);
        }
    }

    /// <summary>Free text. With several expressions the column shows them together, and they are searched as one.</summary>
    public static ListColumn Text(string field, params string[] sql) => new TextColumn(field, sql, nullable: false);

    public static ListColumn OptionalText(string field, string sql) => new TextColumn(field, [sql], nullable: true);

    public static ListColumn Whole(string field, string sql, bool nullable = false) => new NumberColumn(field, sql, isWhole: true, isPercent: false, nullable);

    /// <summary>A number with up to four decimals.</summary>
    public static ListColumn Decimal(string field, string sql) => new NumberColumn(field, sql, isWhole: false, isPercent: false, nullable: false);

    /// <summary>A ratio in the response (0.123) that people read and filter in percentage points (12.3).</summary>
    public static ListColumn Percent(string field, string sql) => new NumberColumn(field, $"({sql}) * 100", isWhole: false, isPercent: true, nullable: true);

    /// <summary>A day without time.</summary>
    public static ListColumn Day(string field, string sql, bool nullable = false) => new DateColumn(field, sql, hasTime: false, nullable, then: null);

    /// <summary>A moment, stored in UTC.</summary>
    /// <param name="then">Sorts the rows of the same moment, in the same direction, so an index in that order serves both.</param>
    public static ListColumn Moment(string field, string sql, bool nullable = false, string? then = null) => new DateColumn(field, sql, hasTime: true, nullable, then);

    /// <summary>A fixed set of values, each stored as the number of its enum member.</summary>
    public static ListColumn Codes<TEnum>(string field, string sql) where TEnum : struct, Enum =>
        new CodeColumn(field, sql, [.. Enum.GetValues<TEnum>().Select(value => (value.ToString(), (object)Convert.ToByte(value, CultureInfo.InvariantCulture)))], sortByPosition: false, nullable: false);

    /// <summary>A fixed set of values stored as text. They sort in the order given.</summary>
    public static ListColumn Codes(string field, string sql, IEnumerable<string> codes, bool nullable = false) =>
        new CodeColumn(field, sql, [.. codes.Select(code => (code, (object)code))], sortByPosition: true, nullable);

    public static ListColumn Flag(string field, string sql) =>
        new CodeColumn(field, sql, [("false", false), ("true", true)], sortByPosition: false, nullable: false);

    private sealed class TextColumn(string field, string[] sql, bool nullable) : ListColumn(field, nullable)
    {
        public override string Kind => "text";

        public override string FilterHelp => "Text it contains, ignoring case and accents. Several words must all appear, in any order.";

        // The first expression is the one the screens show first.
        protected override IReadOnlyList<string> SortSql { get; } = [$"{sql[0]} {Collation}"];

        public override IEnumerable<string> Sql => sql;

        public override string Filter(string text, ListParameters parameters) =>
            string.Join(" AND ", text.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries).Select(word =>
            {
                var name = parameters.Add(SqlLike.Contains(word), DbType.String);
                return $"({string.Join(" OR ", sql.Select(expression => $"{expression} LIKE {name} {Collation}"))})";
            }));
    }

    private sealed partial class NumberColumn(string field, string sql, bool isWhole, bool isPercent, bool nullable) : ListColumn(field, nullable)
    {
        private const int StoredDecimals = 4;

        public override string Kind => "number";

        public override string FilterHelp =>
            "Digits the number contains, exact or rounded as it is typed (`$`, spaces and thousands separators are ignored), " +
            "or `>100`, `>=100`, `<5`, `<=5`, `=10`, `10..20`." +
            (isPercent ? " In percentage points: `>80` is a value above 0.8." : "");

        protected override IReadOnlyList<string> SortSql { get; } = [sql];

        public override IEnumerable<string> Sql => [sql];

        public override string? Filter(string text, ListParameters parameters)
        {
            var clean = NumberNoise().Replace(text, "").Replace('−', '-');
            if (isPercent)
            {
                clean = clean.Replace("%", "", StringComparison.Ordinal);
            }

            if (Comparison.Read(clean) is not { } comparison)
            {
                return Contains(clean, parameters);
            }

            if (ReadNumber(comparison.First) is not { } first)
            {
                return null;
            }

            switch (comparison.Operator)
            {
                // Compared at the decimals typed: a value shown as $29,878 is found by =29878 whatever its cents.
                case "=":
                    return $"{Rounded(Decimals(comparison.First))} = {parameters.Add(first, DbType.Decimal)}";
                case "..":
                    return ReadNumber(comparison.Last) is { } last && first <= last
                        ? $"{sql} BETWEEN {parameters.Add(first, DbType.Decimal)} AND {parameters.Add(last, DbType.Decimal)}"
                        : null;
                default:
                    return $"{sql} {comparison.Operator} {parameters.Add(first, DbType.Decimal)}";
            }
        }

        /// <summary>
        /// The screens round, so the digits are looked for in the exact number and in the number rounded to the decimals
        /// typed. Both are written without trailing zeros, and so is what was typed.
        /// </summary>
        private string? Contains(string typed, ListParameters parameters)
        {
            if (!Number().IsMatch(typed))
            {
                return null;
            }

            // The screens put a + on what adds stock.
            var positive = typed[0] == '+' ? $" AND {sql} > 0" : "";
            var decimals = Decimals(typed);
            var digits = typed.TrimStart('+');
            if (digits.Contains('.', StringComparison.Ordinal))
            {
                digits = digits.TrimEnd('0').TrimEnd('.');
            }

            var name = parameters.Add(SqlLike.Contains(digits), DbType.AnsiString);
            // Digits, a sign and a point: a binary comparison gives the same answer and costs far less.
            var like = $"LIKE {name} COLLATE Latin1_General_100_BIN2";
            return isWhole || decimals >= StoredDecimals
                ? $"{Written(StoredDecimals)} {like}{positive}"
                : $"({Written(StoredDecimals)} {like} OR {Written(decimals)} {like}){positive}";
        }

        private string Rounded(int decimals) => isWhole ? sql : $"CAST({sql} AS decimal(28, {Math.Min(StoredDecimals, decimals)}))";

        private string Written(int decimals) =>
            isWhole || decimals == 0
                ? $"CONVERT(varchar(40), {Rounded(decimals)})"
                : $"RTRIM(RTRIM(CONVERT(varchar(40), {Rounded(decimals)}), '0'), '.')";

        private static int Decimals(string number) => number.IndexOf('.', StringComparison.Ordinal) is >= 0 and var point ? number.Length - point - 1 : 0;

        private static decimal? ReadNumber(string text) =>
            Number().IsMatch(text)
            && decimal.TryParse(text, NumberStyles.AllowLeadingSign | NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture, out var number)
                ? number
                : null;

        [GeneratedRegex(@"[$,\s]")]
        private static partial Regex NumberNoise();

        [GeneratedRegex(@"^[+-]?([0-9]+(\.[0-9]*)?|\.[0-9]+)\z")]
        private static partial Regex Number();
    }

    private sealed partial class DateColumn(string field, string sql, bool hasTime, bool nullable, string? then) : ListColumn(field, nullable)
    {
        public override string Kind => "date";

        public override string FilterHelp =>
            "A year, a month or a day (`2026`, `2026-11`, `2026-11-30`), a comparison (`>=2026-11`) or a range (`2026-11-01..2026-11-30`), both ends included." +
            (hasTime
                ? " Days are UTC. An end can also be an instant with its offset (`2026-12-26T00:00:00-06:00..2026-12-27T00:00:00-06:00`); an instant that ends a range is not included."
                : "");

        protected override IReadOnlyList<string> SortSql { get; } = then is null ? [sql] : [sql, then];

        public override IEnumerable<string> Sql => then is null ? [sql] : [sql, then];

        public override string? Filter(string text, ListParameters parameters)
        {
            var comparison = Comparison.Read(text) ?? new Comparison("=", text.Trim(), "");
            if (Read(comparison.First) is not { } first)
            {
                return null;
            }

            switch (comparison.Operator)
            {
                case ">":
                    return $"{sql} >= {Add(first.End)}";
                case ">=":
                    return $"{sql} >= {Add(first.Start)}";
                case "<":
                    return $"{sql} < {Add(first.Start)}";
                case "<=":
                    return $"{sql} < {Add(first.End)}";
                case "=":
                    return Between(first.Start, first.End);
                default:
                    if (Read(comparison.Last) is not { } last)
                    {
                        return null;
                    }

                    var end = last.IsInstant ? last.Start : last.End;
                    return first.Start < end ? Between(first.Start, end) : null;
            }

            string Add(DateTime value) => parameters.Add(value, DbType.DateTime2);
            string Between(DateTime start, DateTime end) => $"{sql} >= {Add(start)} AND {sql} < {Add(end)}";
        }

        private Period? Read(string text) => ReadPeriod(text) ?? (hasTime ? ReadInstant(text) : null);

        private static Period? ReadPeriod(string text)
        {
            var match = Day().Match(text);
            var (month, day) = (match.Groups["month"], match.Groups["day"]);
            if (!match.Success || !DateTime.TryParseExact(
                    $"{match.Groups["year"].Value}-{(month.Success ? month.Value : "01")}-{(day.Success ? day.Value : "01")}",
                    "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var start))
            {
                return null;
            }

            // The last period of the calendar has no day after it.
            if (start.Year == DateTime.MaxValue.Year && (!month.Success || start.Month == 12) && (!day.Success || start.Day == 31))
            {
                return new Period(start, DateTime.MaxValue, false);
            }

            return new Period(start, day.Success ? start.AddDays(1) : month.Success ? start.AddMonths(1) : start.AddYears(1), false);
        }

        private static Period? ReadInstant(string text)
        {
            // An unescaped + arrives as a space.
            text = text.Replace(' ', '+');
            return Instant().IsMatch(text)
                && DateTimeOffset.TryParse(text, CultureInfo.InvariantCulture, DateTimeStyles.None, out var instant)
                && instant.UtcTicks < DateTime.MaxValue.Ticks
                    ? new Period(instant.UtcDateTime, instant.UtcDateTime.AddTicks(1), true)
                    : null;
        }

        /// <summary>The first moment of what was typed and the first one after it.</summary>
        private sealed record Period(DateTime Start, DateTime End, bool IsInstant);

        [GeneratedRegex(@"^(?<year>[0-9]{4})(-(?<month>[0-9]{2})(-(?<day>[0-9]{2}))?)?\z")]
        private static partial Regex Day();

        [GeneratedRegex(@"^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2}(\.[0-9]{1,7})?)?(Z|[+-][0-9]{2}:[0-9]{2})\z")]
        private static partial Regex Instant();
    }

    private sealed class CodeColumn(string field, string sql, (string Code, object Value)[] codes, bool sortByPosition, bool nullable)
        : ListColumn(field, nullable)
    {
        public override string Kind => "code";

        public override string FilterHelp => $"One or more of {string.Join(", ", codes.Select(c => c.Code))}, separated by commas.";

        protected override IReadOnlyList<string> SortSql { get; } =
            [sortByPosition ? $"CASE {sql} {string.Join(' ', codes.Select((c, position) => $"WHEN '{c.Code}' THEN {position}"))} END" : sql];

        public override IEnumerable<string> Sql => [sql];

        public override string? Filter(string text, ListParameters parameters)
        {
            var names = new List<string>();
            foreach (var typed in text.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
            {
                var index = Array.FindIndex(codes, c => string.Equals(c.Code, typed, StringComparison.OrdinalIgnoreCase));
                if (index < 0)
                {
                    return null;
                }

                names.Add(codes[index].Value switch
                {
                    string code => parameters.Add(code, DbType.AnsiString),
                    bool flag => parameters.Add(flag, DbType.Boolean),
                    var id => parameters.Add(id, DbType.Byte),
                });
            }

            return names.Count > 0 ? $"{sql} IN ({string.Join(", ", names)})" : null;
        }
    }

    /// <summary>A filter written with an operator (`>=10`) or as a range (`10..20`).</summary>
    private sealed record Comparison(string Operator, string First, string Last)
    {
        private static readonly string[] Operators = [">=", "<=", ">", "<", "="];

        /// <summary>Null when the text has neither.</summary>
        public static Comparison? Read(string text)
        {
            text = text.Trim();
            if (Array.Find(Operators, candidate => text.StartsWith(candidate, StringComparison.Ordinal)) is { } found)
            {
                return new Comparison(found, text[found.Length..].Trim(), "");
            }

            return text.IndexOf("..", StringComparison.Ordinal) is >= 0 and var dots
                ? new Comparison("..", text[..dots].Trim(), text[(dots + 2)..].Trim())
                : null;
        }
    }
}

/// <summary>The values of the filters of one request. Each gets a name of its own: @f0, @f1...</summary>
public sealed class ListParameters
{
    private readonly List<(string Name, object Value, DbType Type)> _values = [];

    public string Add(object value, DbType type)
    {
        var name = $"@f{_values.Count}";
        _values.Add((name, value, type));
        return name;
    }

    public void AddTo(DynamicParameters parameters)
    {
        foreach (var (name, value, type) in _values)
        {
            parameters.Add(name, value, type);
        }
    }
}
