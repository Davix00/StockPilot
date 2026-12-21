namespace StockPilot.Api.Infrastructure;

/// <summary>Builds LIKE patterns from user input, escaping the LIKE wildcards it may contain.</summary>
public static class SqlLike
{
    public static string Escape(string value) =>
        value.Replace("[", "[[]", StringComparison.Ordinal)
             .Replace("%", "[%]", StringComparison.Ordinal)
             .Replace("_", "[_]", StringComparison.Ordinal);

    public static string StartsWith(string value) => Escape(value) + "%";

    public static string Contains(string value) => "%" + Escape(value) + "%";
}
