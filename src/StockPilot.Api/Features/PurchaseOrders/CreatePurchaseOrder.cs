using System.ComponentModel.DataAnnotations;
using System.Security.Claims;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.Net.Http.Headers;
using StockPilot.Api.Features.Auth;
using StockPilot.Api.Features.Demo;
using StockPilot.Api.Infrastructure;

namespace StockPilot.Api.Features.PurchaseOrders;

/// <summary>A line of a draft. Without <see cref="UnitCost"/> the line is priced at the product's current cost.</summary>
public sealed record PurchaseOrderLineRequest(
    [Range(1, int.MaxValue)] int ProductId,
    [Range(1, PurchaseOrderCommands.MaxQty)] int Qty,
    [Range(0, PurchaseOrderCommands.MaxUnitCost)] decimal? UnitCost = null);

public sealed record CreatePurchaseOrderRequest(
    [Range(1, int.MaxValue)] int SupplierId,
    [Range(1, int.MaxValue)] int BranchId,
    DateOnly? ExpectedDate = null,
    [MaxLength(PurchaseOrderCommands.MaxLines)] IReadOnlyList<PurchaseOrderLineRequest>? Lines = null) : IHasLines
{
    int IHasLines.LineCount => Lines?.Count ?? 0;
}

public static class CreatePurchaseOrder
{
    public static void Map(IEndpointRouteBuilder app) =>
        app.MapPost("/purchase-orders", HandleAsync)
           .WithName("CreatePurchaseOrder")
           .CreatesDocuments()
           .RequirePolicy(AccessPolicies.Purchasing)
           .WithSummary("Create a draft purchase order")
           .WithDescription(
               "Creates a Draft order for a supplier, shipped to `branchId` (normally the distribution center). " +
               "Lines are optional; each product must belong to the supplier, be active and appear once. " +
               "A line without `unitCost` takes the product's current cost. Returns the order and its `ETag`.")
           .WithETagResponseHeader()
           .ProducesValidationProblem();

    public static async Task<Results<Created<PurchaseOrderDetails>, ProblemHttpResult, ValidationProblem>> HandleAsync(
        CreatePurchaseOrderRequest request,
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

        var parameters = new
        {
            request.SupplierId,
            request.BranchId,
            ExpectedDate = request.ExpectedDate?.ToDateTime(TimeOnly.MinValue),
            Lines = PurchaseOrderCommands.ToLineList(lines),
            UserId = user.GetUserId(),
        };

        await using var connection = await db.OpenAsync(cancellationToken);
        var result = await PurchaseOrderCommands.ExecuteAsync(
            connection, "dbo.PurchaseOrders_Create", parameters, returnsLineIssues: true, cancellationToken);

        if (result.Outcome != PurchaseOrderOutcome.Ok || result.PurchaseOrderId is not { } id)
        {
            return PurchaseOrderCommands.ToFailure<Created<PurchaseOrderDetails>>(result, 0, string.Empty, productIds);
        }

        var order = await GetPurchaseOrderById.LoadAsync(connection, id, cancellationToken)
            ?? throw new InvalidOperationException($"Purchase order {id} disappeared after it was created.");

        response.Headers[HeaderNames.ETag] = order.ETag;
        return TypedResults.Created($"/api/purchase-orders/{id}", order.Order);
    }
}
