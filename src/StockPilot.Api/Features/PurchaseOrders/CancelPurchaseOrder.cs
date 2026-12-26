using System.ComponentModel;
using System.Security.Claims;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.AspNetCore.Mvc;
using StockPilot.Api.Features.Auth;
using StockPilot.Api.Infrastructure;

namespace StockPilot.Api.Features.PurchaseOrders;

public static class CancelPurchaseOrder
{
    public static void Map(IEndpointRouteBuilder app) =>
        app.MapPost("/purchase-orders/{id:int}/cancel", HandleAsync)
           .WithName("CancelPurchaseOrder")
           .RequirePolicy(AccessPolicies.Approval)
           .WithSummary("Cancel an order")
           .WithDescription(
               "Draft or Approved → Cancelled. Orders that have received goods cannot be cancelled. " +
               "Requires `If-Match` with the order's ETag.")
           .WithETagResponseHeader()
           .ProducesProblem(StatusCodes.Status404NotFound)
           .ProducesProblem(StatusCodes.Status409Conflict)
           .ProducesProblem(StatusCodes.Status412PreconditionFailed)
           .ProducesProblem(StatusCodes.Status428PreconditionRequired);

    public static Task<Results<Ok<PurchaseOrderDetails>, ProblemHttpResult, ValidationProblem>> HandleAsync(
        int id,
        [FromHeader(Name = "If-Match"), Description(PurchaseOrderETag.IfMatchDescription)] string? ifMatch,
        ClaimsPrincipal user,
        SqlConnectionFactory db,
        HttpResponse response,
        CancellationToken cancellationToken) =>
        PurchaseOrderCommands.ChangeAsync(
            db, response, id, ifMatch,
            new PurchaseOrderChange("dbo.PurchaseOrders_Cancel", "Only Draft or Approved orders can be cancelled.", user.GetUserId()),
            cancellationToken);
}
