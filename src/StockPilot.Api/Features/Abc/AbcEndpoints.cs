namespace StockPilot.Api.Features.Abc;

/// <summary>
/// ABC classification of products per branch and zone, ranked by sales value inside each product line.
/// The calculation is the stored procedure dbo.Abc_Classify (scripts 2001-2002).
/// </summary>
public static class AbcEndpoints
{
    public static IEndpointRouteBuilder MapAbcEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("").WithTags("Abc");

        RecalculateAbc.Map(group);
        GetAbcClassifications.Map(group);
        GetAbcSummary.Map(group);

        return app;
    }
}

/// <summary>Class codes, best first, as stored in AbcClassification.AbcClass.</summary>
public static class AbcClasses
{
    public static IReadOnlyList<string> All { get; } = ["AAA", "AA", "A", "B", "C", "NEW"];

    /// <summary>Validation pattern for a class query parameter (case-insensitive).</summary>
    public const string Pattern = "^(?i:AAA|AA|A|B|C|NEW)$";

    public const string Description =
        "AAA, AA, A, B or C by cumulative share of the product line's sales value; NEW for products created less than 90 days before the as-of date.";
}
