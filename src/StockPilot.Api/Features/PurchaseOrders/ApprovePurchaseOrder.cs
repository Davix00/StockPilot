using System.ComponentModel;
using System.Security.Claims;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.AspNetCore.Mvc;
using StockPilot.Api.Features.Auth;
using StockPilot.Api.Infrastructure;

namespace StockPilot.Api.Features.PurchaseOrders;

public static class ApprovePurchaseOrder
{
    public static void Map(IEndpointRouteBuilder app) =>
        app.MapPost("/purchase-orders/{id:int}/approve", HandleAsync)
           .WithName("ApprovePurchaseOrder")
           .RequirePolicy(AccessPolicies.Approval)
           .WithSummary("Approve a draft")
           .WithDescription(
               "Draft → Approved. The order needs at least one line. Sets `approvedAt` and `approvedBy`, and `expectedDate` " +
               "(when empty) to today plus the supplier's lead time. Requires `If-Match` with the order's ETag.")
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
            new PurchaseOrderChange("dbo.PurchaseOrders_Approve", "Only Draft orders can be approved.", ApprovedByUserId: user.GetUserId()),
            cancellationToken);
}
