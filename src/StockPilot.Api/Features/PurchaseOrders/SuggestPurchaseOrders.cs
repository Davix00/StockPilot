using System.ComponentModel.DataAnnotations;
using System.Data;
using System.Security.Claims;
using Dapper;
using Microsoft.AspNetCore.Http.HttpResults;
using StockPilot.Api.Features.Auth;
using StockPilot.Api.Features.Demo;
using StockPilot.Api.Infrastructure;

namespace StockPilot.Api.Features.PurchaseOrders;

public sealed record SuggestPurchaseOrdersResponse(
    int BranchId,
    int OrdersCreated,
    int OrdersUpdated,
    int LinesAdded,
    int LinesSkipped,
    IReadOnlyList<SuggestedPurchaseOrder> Orders,
    IReadOnlyList<SkippedSuggestion> Skipped);

/// <summary>A draft that received suggested lines; <see cref="Created"/> is false when an open draft was extended.</summary>
public sealed record SuggestedPurchaseOrder(
    int PurchaseOrderId,
    int SupplierId,
    string SupplierCode,
    string SupplierName,
    bool Created,
    int LinesAdded,
    int QtyAdded,
    decimal ValueAdded);

/// <summary>A suggestion left out because an open draft already has the product.</summary>
public sealed record SkippedSuggestion(int ProductId, string Sku, int SupplierId, int PurchaseOrderId, int SuggestedQty);

public static class SuggestPurchaseOrders
{
    public static void Map(IEndpointRouteBuilder app) =>
        app.MapPost("/purchase-orders/suggest", HandleAsync)
           .WithName("SuggestPurchaseOrders")
           .CreatesDocuments()
           .RequirePolicy(AccessPolicies.Purchasing)
           .WithSummary("Draft purchase orders from purchase suggestions")
           .WithDescription(
               "Turns the branch's purchase targets with `suggestedQty` > 0 into Draft orders, one per supplier, " +
               "priced at current product costs. `branchId` defaults to the distribution center. Safe to repeat: " +
               "a product already on an open draft for the same branch and supplier is skipped, and new lines join " +
               "the supplier's open draft instead of starting another one. Discontinued products are ignored.")
           .ProducesValidationProblem()
           .ProducesProblem(StatusCodes.Status404NotFound);

    public static async Task<Results<Ok<SuggestPurchaseOrdersResponse>, ProblemHttpResult>> HandleAsync(
        ClaimsPrincipal user,
        SqlConnectionFactory db,
        CancellationToken cancellationToken,
        [Range(1, int.MaxValue)] int? branchId = null)
    {
        await using var connection = await db.OpenAsync(cancellationToken);
        await using var results = await connection.QueryMultipleAsync(new CommandDefinition(
            "dbo.PurchaseOrders_Suggest",
            new { BranchId = branchId, UserId = user.GetUserId() },
            commandType: CommandType.StoredProcedure,
            cancellationToken: cancellationToken));

        var outcome = await results.ReadSingleAsync<SuggestOutcome>();
        if (outcome.Outcome != nameof(PurchaseOrderOutcome.Ok))
        {
            return TypedResults.Problem(
                statusCode: StatusCodes.Status404NotFound,
                title: "Branch not found",
                detail: branchId is null
                    ? "There is no distribution center to suggest purchase orders for."
                    : $"There is no branch with id {branchId}.",
                extensions: branchId is null
                    ? ProblemCodes.Extensions("noDistributionCenter")
                    : ProblemCodes.Extensions("branchNotFound", new { Id = branchId }));
        }

        var orders = (await results.ReadAsync<SuggestedPurchaseOrder>()).AsList();
        var skipped = (await results.ReadAsync<SkippedSuggestion>()).AsList();

        return TypedResults.Ok(new SuggestPurchaseOrdersResponse(
            outcome.BranchId!.Value,
            OrdersCreated: orders.Count(order => order.Created),
            OrdersUpdated: orders.Count(order => !order.Created),
            LinesAdded: orders.Sum(order => order.LinesAdded),
            LinesSkipped: skipped.Count,
            orders,
            skipped));
    }

    private sealed record SuggestOutcome(string Outcome, int? BranchId);
}
