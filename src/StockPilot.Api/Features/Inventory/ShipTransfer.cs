using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.AspNetCore.Mvc;
using StockPilot.Api.Features.Auth;
using StockPilot.Api.Features.Demo;
using StockPilot.Api.Infrastructure;

namespace StockPilot.Api.Features.Inventory;

public static class ShipTransfer
{
    public static void Map(IEndpointRouteBuilder app) =>
        app.MapPost("/transfers/{id:int}/ship", HandleAsync)
           .WithName("ShipTransfer")
           .CreatesMovements()
           .RequirePolicy(AccessPolicies.Warehousing)
           .WithSummary("Ship a transfer")
           .WithDescription(
               "Draft -> InTransit. Writes a TransferOut movement per line at the origin, all or nothing; 409 with `shortages` " +
               "when the origin does not have the stock. Requires If-Match with the transfer's ETag: 428 when missing, 412 when " +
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
        Transfers.TransitionAsync("dbo.Inventory_ShipTransfer", id, ifMatch, httpContext, db, cancellationToken);
}
