using System.ComponentModel;
using System.ComponentModel.DataAnnotations;
using System.Data;
using System.Security.Claims;
using Dapper;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.AspNetCore.Mvc;
using StockPilot.Api.Features.Auth;
using StockPilot.Api.Features.Demo;
using StockPilot.Api.Infrastructure;

namespace StockPilot.Api.Features.PurchaseOrders;

public sealed record ReceivePurchaseOrderLine(
    [Range(1, int.MaxValue)] int ProductId,
    [Range(1, PurchaseOrderCommands.MaxQty)] int Qty);

public sealed record ReceivePurchaseOrderRequest(
    [Required, MinLength(1), MaxLength(PurchaseOrderCommands.MaxLines)] IReadOnlyList<ReceivePurchaseOrderLine>? Lines);

public static class ReceivePurchaseOrder
{
    public static void Map(IEndpointRouteBuilder app) =>
        app.MapPost("/purchase-orders/{id:int}/receive", HandleAsync)
           .WithName("ReceivePurchaseOrder")
           .CreatesMovements()
           .RequirePolicy(AccessPolicies.Warehousing)
           .WithSummary("Receive goods")
           .WithDescription(
               "Records the quantities received now at the order's branch, for an Approved or PartiallyReceived order. " +
               "Partial receipts are allowed; a line cannot receive more than it has outstanding (409, nothing is " +
               "received). In one transaction it posts a Receipt movement per product through the inventory movement " +
               "engine (which adds the units to stock and records the stockout days of an item that was out of stock) " +
               "and moves the order to PartiallyReceived or Received. Requires `If-Match` with the order's ETag.")
           .WithETagResponseHeader()
           .ProducesValidationProblem()
           .ProducesProblem(StatusCodes.Status404NotFound)
           .ProducesProblem(StatusCodes.Status409Conflict)
           .ProducesProblem(StatusCodes.Status412PreconditionFailed)
           .ProducesProblem(StatusCodes.Status428PreconditionRequired);

    public static async Task<Results<Ok<PurchaseOrderDetails>, ProblemHttpResult, ValidationProblem>> HandleAsync(
        int id,
        ReceivePurchaseOrderRequest request,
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
            "dbo.PurchaseOrders_Receive",
            "Only Approved or PartiallyReceived orders can receive goods.",
            user.GetUserId(),
            ToReceiptList(lines),
            productIds);

        return await PurchaseOrderCommands.ChangeAsync(db, response, id, ifMatch, change, cancellationToken);
    }

    private static SqlMapper.ICustomQueryParameter ToReceiptList(IEnumerable<ReceivePurchaseOrderLine> lines)
    {
        var table = new DataTable();
        table.Columns.Add("ProductId", typeof(int));
        table.Columns.Add("ReceivedQty", typeof(int));
        foreach (var line in lines)
        {
            table.Rows.Add(line.ProductId, line.Qty);
        }

        return table.AsTableValuedParameter("dbo.PurchaseOrderReceiptList");
    }
}
