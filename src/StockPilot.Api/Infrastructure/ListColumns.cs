using System.Text.RegularExpressions;
using Dapper;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.OpenApi;

namespace StockPilot.Api.Infrastructure;

/// <summary>A join of a list and the aliases it adds.</summary>
public sealed record ListJoin(string Sql, params string[] Aliases);

/// <summary>
/// The sorting and the column filters of a list: `sort=field`, `sort=-field` and one `f.field=text` per column, all
/// combined with AND, together with the endpoint's own parameters. Everything that becomes SQL is written in the
/// definition of the list; a request only picks from it, and the text it sends is always a parameter.
/// </summary>
public sealed class ListColumns
{
    public const string SortKey = "sort";
    public const string FilterPrefix = "f.";
    public const int MaxFilterLength = 100;

    private readonly Dictionary<string, ListColumn> _byField;
    private readonly (string Sql, bool Descending)[] _key;

    /// <param name="table">The table with its alias.</param>
    /// <param name="filter">The endpoint's own condition, without WHERE.</param>
    /// <param name="defaultOrder">The order without `sort`. It must end in a unique key too.</param>
    /// <param name="key">Unique per row. It closes every sort, so the pages never repeat or lose a row.</param>
    /// <param name="totals">What the first result of the query counts and adds up over every row that passes the filters.</param>
    /// <param name="joins">In dependency order. None may add or remove rows: a query takes only the ones it needs.</param>
    public ListColumns(
        string table, string filter, string defaultOrder, (string Sql, bool Descending)[] key, ListJoin[] joins, ListColumn[] columns,
        string totals = "COUNT(*)")
    {
        (Table, Filter, DefaultOrder, Joins, Columns, Totals, _key) = (table, filter, defaultOrder, joins, columns, totals, key);
        _byField = columns.ToDictionary(column => column.Field, StringComparer.OrdinalIgnoreCase);
    }

    public string Table { get; }

    public string Filter { get; }

    public string DefaultOrder { get; }

    public string Totals { get; }

    public IReadOnlyList<ListJoin> Joins { get; }

    public IReadOnlyList<ListColumn> Columns { get; }

    /// <summary>What the request asks for, or the 400 that says which part of it cannot be read.</summary>
    public (ListQuery? Query, ValidationProblem? Problem) Read(IQueryCollection request)
    {
        var order = DefaultOrder;
        var orderSql = new List<string> { DefaultOrder };
        if (request.TryGetValue(SortKey, out var sorts) && !(sorts.Count == 1 && string.IsNullOrWhiteSpace(sorts[0])))
        {
            var sort = sorts.Count == 1 ? sorts[0]!.Trim() : sorts.ToString();
            var descending = sort.StartsWith('-');
            if (!_byField.TryGetValue(descending ? sort[1..] : sort, out var column))
            {
                return (null, Problem(
                    SortKey, "unknown_sort", new { field = descending ? sort[1..] : sort },
                    $"This list cannot be sorted by that. Use one of: {Fields}; a '-' before it sorts descending."));
            }

            order = OrderBy(column, descending);
            orderSql = [order];
        }

        var parameters = new ListParameters();
        var conditions = new List<string>();
        var filtered = new HashSet<string>();
        var filterSql = new List<string> { Filter };
        foreach (var (key, values) in request)
        {
            if (!key.StartsWith(FilterPrefix, StringComparison.OrdinalIgnoreCase))
            {
                continue;
            }

            if (!_byField.TryGetValue(key[FilterPrefix.Length..], out var column))
            {
                return (null, Problem(
                    key, "unknown_filter", new { field = key[FilterPrefix.Length..] }, $"This list has no such column. Use one of: {Fields}."));
            }

            // An empty box filters nothing.
            if (values.Count == 1 && string.IsNullOrWhiteSpace(values[0]))
            {
                continue;
            }

            var condition = values.Count == 1 && values[0]!.Length <= MaxFilterLength ? column.Filter(values[0]!, parameters) : null;
            if (condition is null)
            {
                return (null, Problem(
                    key, "invalid_filter", new { field = column.Field, kind = column.Kind },
                    $"The filter cannot be read. {column.FilterHelp} One filter per column, up to {MaxFilterLength} characters."));
            }

            conditions.Add(condition);
            filtered.Add(column.Field);
            filterSql.AddRange(column.Sql);
        }

        var where = string.Concat(conditions.Select(condition => $"\n  AND ({condition})"));
        return (new ListQuery(this, $"{Filter}{where}", order, JoinsOf([Totals, .. filterSql]), JoinsOf([.. filterSql, .. orderSql]), parameters, filtered), null);
    }

    private string Fields => string.Join(", ", Columns.Select(column => column.Field));

    private string OrderBy(ListColumn column, bool descending)
    {
        // SQL Server rejects an ORDER BY that names the same column twice.
        var used = new HashSet<string>();
        return string.Join(", ", column.Sort(descending).Concat(_key)
            .Where(part => used.Add(part.Sql))
            .Select(part => part.Descending ? $"{part.Sql} DESC" : part.Sql));
    }

    /// <summary>The joins whose aliases the SQL mentions, and the ones those need.</summary>
    private string JoinsOf(List<string> sql)
    {
        var needed = new List<string>();
        foreach (var join in Joins.Reverse())
        {
            if (join.Aliases.Any(alias => sql.Exists(text => Regex.IsMatch(text, $@"\b{alias}\."))))
            {
                needed.Insert(0, join.Sql);
                sql.Add(join.Sql);
            }
        }

        return string.Concat(needed.Select(join => $"\n{join}"));
    }

    private static ValidationProblem Problem(string key, string code, object parameters, string message)
    {
        var problem = new FieldErrors().Add(key, message, code, parameters).ToProblem();
        foreach (var (name, value) in ProblemCodes.Extensions(code, parameters))
        {
            problem.ProblemDetails.Extensions[name] = value;
        }

        return problem;
    }
}

/// <summary>The SQL of one request. The values of its filters are in the parameters, never in the text.</summary>
public sealed class ListQuery(ListColumns list, string where, string orderBy, string filterJoins, string pageJoins, ListParameters parameters, HashSet<string> filtered)
{
    public string OrderBy => orderBy;

    /// <summary>True when the request filters by this column.</summary>
    public bool Filters(string field) => filtered.Contains(field);

    /// <summary>Counts the rows that pass every filter and adds up their totals.</summary>
    public string Count => $"SELECT {list.Totals}\nFROM {list.Table}{filterJoins}\nWHERE {where}";

    /// <summary>FROM, WHERE and the page: put a SELECT before it.</summary>
    public string Page => $"""
        FROM {list.Table}{pageJoins}
        WHERE {where}
        ORDER BY {orderBy}
        OFFSET @Offset ROWS FETCH NEXT @PageSize ROWS ONLY
        """;

    /// <summary>
    /// Closes both queries. RECOMPILE lets SQL Server drop the parameters that do not apply and pick the plan for these
    /// filters. It cannot guess how many rows contain a text, so with a filter it also needs two hints:
    /// - DISABLE_OPTIMIZER_ROWGOAL: otherwise it may expect to fill the page soon and walk the list in its order until it
    ///   finds enough matches. A word found nowhere then reads the whole ledger row by row (2 s instead of 25 ms).
    /// - MIN_GRANT_PERCENT: otherwise it may reserve memory for a few rows and finish the joins and the sort on disk.
    /// </summary>
    public string Option => filtered.Count > 0
        ? "OPTION (RECOMPILE, USE HINT('DISABLE_OPTIMIZER_ROWGOAL'), MIN_GRANT_PERCENT = 1)"
        : "OPTION (RECOMPILE)";

    /// <summary>
    /// The totals and the page. The page finds its keys first and reads everything else for those rows only.
    /// </summary>
    /// <param name="select">The columns of the response, with every join of the list at hand.</param>
    /// <param name="keyColumns">The primary key of the table.</param>
    public string PageSql(string select, params string[] keyColumns)
    {
        var alias = list.Table[(list.Table.LastIndexOf(' ') + 1)..];
        return $"""
            {Count}
            {Option};

            WITH PageRows AS (
            SELECT {string.Join(", ", keyColumns.Select(column => $"{alias}.{column}"))}
            {Page}
            )
            SELECT {select}
            FROM PageRows AS r
            JOIN {list.Table} ON {string.Join(" AND ", keyColumns.Select(column => $"{alias}.{column} = r.{column}"))}
            {string.Join('\n', list.Joins.Select(join => join.Sql))}
            ORDER BY {orderBy}
            {Option};
            """;
    }

    /// <summary>Every row that passes the filters, for a list without pages.</summary>
    public string AllSql(string select) => $"""
        SELECT {select}
        FROM {list.Table}
        {string.Join('\n', list.Joins.Select(join => join.Sql))}
        WHERE {where}
        ORDER BY {orderBy}
        OPTION (RECOMPILE);
        """;

    /// <summary>The endpoint's own parameters plus the values of the filters.</summary>
    public DynamicParameters Parameters(object own)
    {
        var all = new DynamicParameters(own);
        parameters.AddTo(all);
        return all;
    }
}

public static class ListColumnsOpenApi
{
    /// <summary>Documents `sort` and the filter of every column, which the handler reads from the query string itself.</summary>
    public static RouteHandlerBuilder WithColumns(this RouteHandlerBuilder builder, ListColumns columns)
    {
        builder.AddOpenApiOperationTransformer((operation, _, _) =>
        {
            operation.Parameters ??= [];
            Add(ListColumns.SortKey, $"Column to sort by; a `-` before it sorts descending. One of {string.Join(", ", columns.Columns.Select(c => $"`{c.Field}`"))}.");
            foreach (var column in columns.Columns)
            {
                Add(ListColumns.FilterPrefix + column.Field, column.FilterHelp);
            }

            return Task.CompletedTask;

            void Add(string name, string description) => operation.Parameters.Add(new OpenApiParameter
            {
                Name = name,
                In = ParameterLocation.Query,
                Description = description,
                Schema = new OpenApiSchema { Type = JsonSchemaType.String },
            });
        });
        return builder.ProducesValidationProblem();
    }
}
