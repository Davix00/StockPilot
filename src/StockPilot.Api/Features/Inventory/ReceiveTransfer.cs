using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.AspNetCore.Mvc;
using StockPilot.Api.Features.Auth;
using StockPilot.Api.Features.Demo;
using StockPilot.Api.Infrastructure;

namespace StockPilot.Api.Features.Inventory;

public static class ReceiveTransfer
{
    public static void Map(IEndpointRouteBuilder app) =>
        app.MapPost("/transfers/{id:int}/receive", HandleAsync)
           .WithName("ReceiveTransfer")
           .CreatesMovements()
           .RequirePolicy(AccessPolicies.Warehousing)
           .WithSummary("Receive a transfer")
           .WithDescription(
               "InTransit -> Received. Writes a TransferIn movement per line at the destination. Requires If-Match with the " +
               "transfer's ETag: 428 when missing, 412 when the transfer changed since it was read, 409 when it is not InTransit.")
           .ProducesProblem(StatusCodes.Status404NotFound)
           .ProducesProblem(StatusCodes.Status409Conflict)
           .ProducesProblem(StatusCodes.Status412PreconditionFailed)
           .ProducesProblem(StatusCodes.Status428PreconditionRequired);

    public static Task<Results<Ok<TransferDetails>, ProblemHttpResult>> HandleAsync(
        int id,
        [FromHeader(Name = "If-Match")] string? ifMatch,
        HttpContext httpContext,
        SqlConnectionFactory db,
        CancellationToken cancellationToken) =>
        Transfers.TransitionAsync("dbo.Inventory_ReceiveTransfer", id, ifMatch, httpContext, db, cancellationToken);
}
