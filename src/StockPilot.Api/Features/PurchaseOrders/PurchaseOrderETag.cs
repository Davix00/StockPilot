using System.Diagnostics.CodeAnalysis;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.Net.Http.Headers;
using Microsoft.OpenApi;
using StockPilot.Api.Infrastructure;

namespace StockPilot.Api.Features.PurchaseOrders;

/// <summary>
/// Optimistic concurrency for purchase orders with HTTP preconditions.
/// The ETag of an order is its header rowversion as a strong entity tag (<c>"00000000000007D1"</c>); every
/// change to the order or its lines changes it. Reads return it in the <c>ETag</c> header; every change
/// requires it in <c>If-Match</c> (<c>428</c> without it, <c>412</c> when the order changed since).
/// <c>If-Match: *</c> skips the version check.
/// </summary>
public static class PurchaseOrderETag
{
    public const string IfMatchDescription =
        "ETag of the purchase order, as returned by GET /api/purchase-orders/{id} or the previous change. Required.";

    // Real rowversions are never zero, so this value never matches: used for tags that cannot be a version.
    private static readonly byte[] NoMatch = new byte[8];

    public static string Format(byte[] rowVersion) => $"\"{Convert.ToHexString(rowVersion)}\"";

    /// <summary>
    /// Reads the <c>If-Match</c> header. On success <paramref name="rowVersion"/> is the version to check,
    /// or null for <c>*</c>. Fails with 428 when the header is missing and 400 when it is malformed.
    /// </summary>
    public static bool TryParseIfMatch(
        string? ifMatch,
        out byte[]? rowVersion,
        [NotNullWhen(false)] out ProblemHttpResult? problem)
    {
        rowVersion = null;
        problem = null;

        if (string.IsNullOrWhiteSpace(ifMatch))
        {
            problem = TypedResults.Problem(
                statusCode: StatusCodes.Status428PreconditionRequired,
                title: "If-Match header required",
                detail: "Changing a purchase order requires an If-Match header with its current ETag. " +
                        "Get the order first and send back its ETag.",
                type: "https://www.rfc-editor.org/rfc/rfc6585#section-3",
                extensions: ProblemCodes.Extensions("versionRequired"));
            return false;
        }

        if (!EntityTagHeaderValue.TryParseStrictList([ifMatch], out var tags) || tags.Count != 1)
        {
            problem = TypedResults.Problem(
                statusCode: StatusCodes.Status400BadRequest,
                title: "Invalid If-Match header",
                detail: "If-Match must hold a single entity tag, such as \"00000000000007D1\", or *.",
                extensions: ProblemCodes.Extensions("invalidVersion"));
            return false;
        }

        var tag = tags[0];
        if (tag.Tag.Equals("*", StringComparison.Ordinal))
        {
            return true;
        }

        // If-Match uses strong comparison (RFC 9110, 13.1.1): a weak tag never matches.
        var value = tag.Tag.Subsegment(1, tag.Tag.Length - 2).Value;
        rowVersion = !tag.IsWeak && value is { Length: 16 } && IsHex(value) ? Convert.FromHexString(value) : NoMatch;
        return true;
    }

    /// <summary>Documents the <c>ETag</c> header on the endpoint's 200 and 201 responses.</summary>
    public static RouteHandlerBuilder WithETagResponseHeader(this RouteHandlerBuilder builder) =>
        builder.AddOpenApiOperationTransformer((operation, _, _) =>
        {
            foreach (var (status, response) in operation.Responses ?? [])
            {
                if (status is "200" or "201" && response is OpenApiResponse concrete)
                {
                    concrete.Headers ??= new Dictionary<string, IOpenApiHeader>();
                    concrete.Headers[HeaderNames.ETag] = new OpenApiHeader
                    {
                        Description = "Current version of the purchase order. Send it back in If-Match to change the order.",
                        Schema = new OpenApiSchema { Type = JsonSchemaType.String },
                    };
                }
            }

            return Task.CompletedTask;
        });

    private static bool IsHex(string value) => value.All(Uri.IsHexDigit);
}
