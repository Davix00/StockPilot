using System.ComponentModel.DataAnnotations;
using System.Data;
using Dapper;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.Data.SqlClient;
using StockPilot.Api.Features.Auth;
using StockPilot.Api.Features.Demo;
using StockPilot.Api.Infrastructure;

namespace StockPilot.Api.Features.Inventory;

/// <param name="TransferId">The Draft transfer created; null when there was nothing to add.</param>
/// <param name="LineCount">Lines of that transfer.</param>
/// <param name="TotalQty">Units on that transfer.</param>
/// <param name="ShortLines">Products the store still needs that the distribution center cannot cover in full.</param>
/// <param name="ShortQty">Units missing on them.</param>
public sealed record SuggestTransferResponse(int? TransferId, int LineCount, int TotalQty, int ShortLines, int ShortQty);

public static class SuggestTransfer
{
    public static void Map(IEndpointRouteBuilder app) =>
        app.MapPost("/transfers/suggest", HandleAsync)
           .WithName("SuggestTransfer")
           .CreatesDocuments()
           .RequirePolicy(AccessPolicies.TransferRequests)
           .WithSummary("Draft a store's suggested transfer")
           .WithDescription(
               "Drafts one transfer from the distribution center with what the purchase targets of the store `branchId` suggest, " +
               "limited to what the distribution center has available: on hand minus the units on its open Draft transfers. " +
               "Units already on hand, on open transfers or on open purchase orders for the store are not requested again, so it is safe " +
               "to repeat; `transferId` is null when there is nothing to add. `shortLines` and `shortQty` are what the " +
               "distribution center cannot cover. Shipping checks the stock again. The distribution center itself is a 400.")
           .ProducesValidationProblem()
           .ProducesProblem(StatusCodes.Status404NotFound)
           .ProducesProblem(StatusCodes.Status409Conflict);

    public static async Task<Results<Ok<SuggestTransferResponse>, ProblemHttpResult>> HandleAsync(
        [Range(1, int.MaxValue)] int branchId,
        SqlConnectionFactory db,
        CancellationToken cancellationToken)
    {
        try
        {
            await using var connection = await db.OpenAsync(cancellationToken);
            return TypedResults.Ok(await connection.QuerySingleAsync<SuggestTransferResponse>(new CommandDefinition(
                "dbo.Inventory_SuggestTransfer", new { BranchId = branchId }, commandType: CommandType.StoredProcedure, cancellationToken: cancellationToken)));
        }
        catch (SqlException exception) when (InventoryProblems.TryCreate(exception, out var problem))
        {
            return problem;
        }
    }
}
