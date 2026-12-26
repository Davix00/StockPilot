using System.ComponentModel;
using System.ComponentModel.DataAnnotations;
using System.Security.Claims;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.AspNetCore.Mvc;
using StockPilot.Api.Features.Auth;
using StockPilot.Api.Features.Demo;
using StockPilot.Api.Infrastructure;

namespace StockPilot.Api.Features.PurchaseOrders;

public sealed record ReplacePurchaseOrderLinesRequest(
    [Required, MaxLength(PurchaseOrderCommands.MaxLines)] IReadOnlyList<PurchaseOrderLineRequest>? Lines) : IHasLines
{
    int IHasLines.LineCount => Lines?.Count ?? 0;
}

public static class ReplacePurchaseOrderLines
{
    public static void Map(IEndpointRouteBuilder app) =>
        app.MapPut("/purchase-orders/{id:int}/lines", HandleAsync)
           .WithName("ReplacePurchaseOrderLines")
           .RequirePolicy(AccessPolicies.Purchasing)
           .WithSummary("Replace the lines of a draft")
           .WithDescription(
               "Replaces all lines of a Draft order: products not listed are removed, listed ones are added or " +
               "updated. A line without `unitCost` keeps its current cost (or takes the product's cost if new). " +
               "Requires `If-Match` with the order's ETag; returns the order and its new `ETag`.")
           .WithETagResponseHeader()
           .ProducesValidationProblem()
           .ProducesProblem(StatusCodes.Status404NotFound)
           .ProducesProblem(StatusCodes.Status409Conflict)
           .ProducesProblem(StatusCodes.Status412PreconditionFailed)
           .ProducesProblem(StatusCodes.Status428PreconditionRequired);

    public static async Task<Results<Ok<PurchaseOrderDetails>, ProblemHttpResult, ValidationProblem>> HandleAsync(
        int id,
        ReplacePurchaseOrderLinesRequest request,
        [FromHeader(Name = "If-Match"), Description(PurchaseOrderETag.IfMatchDescription)] string? ifMatch,
        ClaimsPrincipal user,
        SqlConnectionFactory db,
        HttpResponse response,
        CancellationToken cancellationToken)
    {
        var lines = request.Lines ?? [];
        var productIds = lines.Select(line => line.ProductId).ToList();
        var duplicates = PurchaseOrderCommands.FindDuplicateProducts(productIds);
        if (duplicates.Count > 0)
        {
            return duplicates.ToProblem();
        }

        var change = new PurchaseOrderChange(
            "dbo.PurchaseOrders_ReplaceLines",
            "Only Draft orders can be edited.",
            user.GetUserId(),
            PurchaseOrderCommands.ToLineList(lines),
            productIds);

        return await PurchaseOrderCommands.ChangeAsync(db, response, id, ifMatch, change, cancellationToken);
    }
}
