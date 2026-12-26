using System.Globalization;
using System.Threading.RateLimiting;
using Dapper;
using StockPilot.Api.Features.Auth;
using StockPilot.Api.Infrastructure;

namespace StockPilot.Api.Features.Demo;

/// <summary>A request that writes a document line by line.</summary>
public interface IHasLines
{
    int LineCount { get; }
}

/// <summary>What the anonymous visitors of the public demo may write. Every limit is off (0) unless it is configured.</summary>
public static class DemoLimits
{
    public const string ReadsPerMinuteKey = "Demo:ReadsPerMinute";
    public const string WritesPerMinuteKey = "Demo:WritesPerMinute";
    public const string WritesPerDayKey = "Demo:WritesPerDay";
    public const string MaxDocumentsKey = "Demo:MaxDocuments";
    public const string MaxLinesKey = "Demo:MaxLinesPerDocument";
    public const string MaxMovementsKey = "Demo:MaxMovements";

    private static readonly TimeSpan OneMinute = TimeSpan.FromMinutes(1);
    private static readonly TimeSpan OneDay = TimeSpan.FromDays(1);

    /// <summary>
    /// The limits per client address. They live in memory, so they start again with the container; the caps on
    /// documents and movements are in the database and hold for everyone together.
    /// </summary>
    public static PartitionedRateLimiter<HttpContext> PerAddress() => PartitionedRateLimiter.CreateChained(
        Window(ReadsPerMinuteKey, OneMinute, writes: false),
        Window(WritesPerMinuteKey, OneMinute, writes: true),
        Window(WritesPerDayKey, OneDay, writes: true));

    /// <summary>Marks an endpoint that creates purchase orders or transfers.</summary>
    public static RouteHandlerBuilder CreatesDocuments(this RouteHandlerBuilder builder) => builder.WithMetadata(DemoCap.Documents);

    /// <summary>Marks an endpoint that writes the ledger.</summary>
    public static RouteHandlerBuilder CreatesMovements(this RouteHandlerBuilder builder) => builder.WithMetadata(DemoCap.Movements);

    /// <summary>Applies the caps on documents, lines and movements to the endpoints of a group.</summary>
    public static RouteGroupBuilder WithDemoCaps(this RouteGroupBuilder group)
    {
        group.AddEndpointFilter(async (context, next) =>
        {
            var services = context.HttpContext.RequestServices;
            var configuration = services.GetRequiredService<IConfiguration>();
            if (!configuration.GetValue<bool>(GetDemoAccounts.EnabledKey))
            {
                return await next(context);
            }

            var maxLines = configuration.GetValue<int>(MaxLinesKey);
            if (maxLines > 0 && context.Arguments.OfType<IHasLines>().Any(request => request.LineCount > maxLines))
            {
                return new FieldErrors()
                    .Add("Lines", $"The demo accepts at most {maxLines} lines in a document.", "demoTooManyLines", new { max = maxLines })
                    .ToProblem();
            }

            if (context.HttpContext.GetEndpoint()?.Metadata.GetMetadata<DemoCap>() is { } cap && configuration.GetValue<int>(cap.Key) is > 0 and var max)
            {
                await using var connection = await services.GetRequiredService<SqlConnectionFactory>().OpenAsync(context.HttpContext.RequestAborted);
                var count = await connection.ExecuteScalarAsync<long>(new CommandDefinition(cap.CountSql, cancellationToken: context.HttpContext.RequestAborted));
                if (count >= max)
                {
                    return TypedResults.Problem(
                        statusCode: StatusCodes.Status409Conflict,
                        title: "The demo is full for today",
                        detail: $"Visitors have already created {max} {cap.What}. The data goes back to its start every day.",
                        extensions: ProblemCodes.Extensions(cap.Code, new { max }));
                }
            }

            return await next(context);
        });
        return group;
    }

    /// <summary>The answer to a request over one of the limits per address.</summary>
    public static IResult Rejected(TimeSpan wait)
    {
        var isDaily = wait > OneMinute;
        var seconds = Math.Max(1, (int)Math.Ceiling(wait.TotalSeconds));
        var hours = Math.Max(1, (int)Math.Ceiling(wait.TotalHours));
        return TypedResults.Problem(
            statusCode: StatusCodes.Status429TooManyRequests,
            title: "Too many requests",
            detail: isDaily
                ? $"The demo limits the changes per day from one address. Try again in {hours} hours."
                : $"Try again in {seconds.ToString(CultureInfo.InvariantCulture)} seconds.",
            type: "https://www.rfc-editor.org/rfc/rfc6585#section-4",
            extensions: isDaily ? ProblemCodes.Extensions("tooManyChangesToday", new { hours }) : ProblemCodes.Extensions("tooManyRequests", new { seconds }));
    }

    private static PartitionedRateLimiter<HttpContext> Window(string key, TimeSpan window, bool writes) =>
        PartitionedRateLimiter.Create<HttpContext, string>(context =>
        {
            var limit = context.RequestServices.GetRequiredService<IConfiguration>().GetValue<int>(key);
            return limit <= 0 || !Counts(context.Request, writes)
                ? RateLimitPartition.GetNoLimiter(string.Empty)
                : RateLimitPartition.GetFixedWindowLimiter(
                    SignInSetup.ClientAddress(context.Connection.RemoteIpAddress),
                    _ => new FixedWindowRateLimiterOptions { PermitLimit = limit, Window = window });
        });

    /// <summary>Signing in has its own limit, and signing out is always possible.</summary>
    private static bool Counts(HttpRequest request, bool writes) =>
        request.Path.StartsWithSegments(ApiRoutes.Prefix)
        && (HttpMethods.IsGet(request.Method) || HttpMethods.IsHead(request.Method)
            ? !writes
            : writes && !request.Path.StartsWithSegments(ApiRoutes.Prefix + "/auth"));

    /// <summary>A cap on what exists beyond the baseline of the demo.</summary>
    private sealed record DemoCap(string Key, string What, string Code, string CountSql)
    {
        public static readonly DemoCap Documents = new(
            MaxDocumentsKey,
            "orders and transfers",
            "demoDocumentsFull",
            """
            SELECT (SELECT COUNT_BIG(*) FROM dbo.PurchaseOrder WHERE PurchaseOrderId > ISNULL((SELECT LastPurchaseOrderId FROM demo.Baseline), 0))
                 + (SELECT COUNT_BIG(*) FROM dbo.Transfer WHERE TransferId > ISNULL((SELECT LastTransferId FROM demo.Baseline), 0));
            """);

        public static readonly DemoCap Movements = new(
            MaxMovementsKey,
            "movements",
            "demoMovementsFull",
            "SELECT COUNT_BIG(*) FROM dbo.InventoryMovement WHERE MovementId > (SELECT LastMovementId FROM demo.Baseline);");
    }
}
