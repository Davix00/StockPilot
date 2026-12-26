using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.AspNetCore.Mvc;
using StockPilot.Api.Features.Auth;
using StockPilot.Api.Infrastructure;

namespace StockPilot.Api.Features.Inventory;

public static class CancelTransfer
{
    public static void Map(IEndpointRouteBuilder app) =>
        app.MapPost("/transfers/{id:int}/cancel", HandleAsync)
           .WithName("CancelTransfer")
           .RequirePolicy(AccessPolicies.TransferRequests)
           .WithSummary("Cancel a transfer")
           .WithDescription(
               "Draft -> Cancelled. No stock moves; the units stop counting as in transit for the destination and are available " +
               "to transfer suggestions again. Requires If-Match with the transfer's ETag: 428 when missing, 412 when " +
               "the transfer changed since it was read, 409 when it is not a Draft.")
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
        Transfers.TransitionAsync("dbo.Inventory_CancelTransfer", id, ifMatch, httpContext, db, cancellationToken);
}
