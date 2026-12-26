using System.Data;
using Dapper;
using Microsoft.AspNetCore.Http.HttpResults;
using StockPilot.Api.Infrastructure;

namespace StockPilot.Api.Features.Inventory;

public static class GetTransferById
{
    public static void Map(IEndpointRouteBuilder app) =>
        app.MapGet("/transfers/{id:int}", HandleAsync)
           .WithName("GetTransferById")
           .WithSummary("Get a transfer")
           .WithDescription("Transfer header, status, dates and lines. The ETag header (also `version`) is the concurrency token for ship and receive.")
           .ProducesProblem(StatusCodes.Status404NotFound);

    public static async Task<Results<Ok<TransferDetails>, ProblemHttpResult>> HandleAsync(
        int id,
        HttpContext httpContext,
        SqlConnectionFactory db,
        CancellationToken cancellationToken)
    {
        await using var connection = await db.OpenAsync(cancellationToken);
        await using var results = await connection.QueryMultipleAsync(new CommandDefinition(
            "dbo.Inventory_GetTransfer", new { TransferId = id }, commandType: CommandType.StoredProcedure, cancellationToken: cancellationToken));

        var transfer = await Transfers.ReadAsync(results);
        if (transfer is null)
        {
            return TypedResults.Problem(
                statusCode: StatusCodes.Status404NotFound,
                title: "Transfer not found",
                detail: $"There is no transfer with id {id}.",
                extensions: ProblemCodes.Extensions("transferNotFound", new { id }));
        }

        httpContext.Response.Headers.ETag = transfer.ETag;
        return TypedResults.Ok(transfer);
    }
}
