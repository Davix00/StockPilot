using System.ComponentModel.DataAnnotations;
using System.Data;
using Dapper;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.Data.SqlClient;
using StockPilot.Api.Features.Auth;
using StockPilot.Api.Features.Demo;
using StockPilot.Api.Infrastructure;

namespace StockPilot.Api.Features.Inventory;

/// <param name="FromBranchId">Origin branch; its stock is checked when the transfer ships.</param>
/// <param name="ToBranchId">Destination branch, different from the origin.</param>
/// <param name="Lines">One line per product, with a positive quantity.</param>
public sealed record CreateTransferRequest(
    [property: Range(1, int.MaxValue)] int FromBranchId,
    [property: Range(1, int.MaxValue)] int ToBranchId,
    [property: Required, MinLength(1), MaxLength(MovementLines.MaxLines)] IReadOnlyList<MovementLine>? Lines) : IValidatableObject, IHasLines
{
    int IHasLines.LineCount => Lines?.Count ?? 0;

    public IEnumerable<ValidationResult> Validate(ValidationContext validationContext)
    {
        if (FromBranchId == ToBranchId)
        {
            yield return new ValidationResult("A transfer must go to a different branch.", [nameof(ToBranchId)]);
        }

        if (Lines is null)
        {
            yield break;
        }

        for (var i = 0; i < Lines.Count; i++)
        {
            if (Lines[i].Qty <= 0)
            {
                yield return new ValidationResult("Transfer quantities must be positive.", [$"{nameof(Lines)}[{i}].{nameof(MovementLine.Qty)}"]);
            }
        }

        foreach (var result in MovementLines.ValidateDistinctProducts(Lines, nameof(Lines)))
        {
            yield return result;
        }
    }
}

public static class CreateTransfer
{
    public static void Map(IEndpointRouteBuilder app) =>
        app.MapPost("/transfers", HandleAsync)
           .WithName("CreateTransfer")
           .CreatesDocuments()
           .RequirePolicy(AccessPolicies.Warehousing)
           .WithSummary("Create a transfer")
           .WithDescription(
               "Creates a Draft transfer between two branches. Stock does not move yet: shipping checks the origin's stock " +
               "and writes the TransferOut movements. The response carries the ETag to send in If-Match when shipping.")
           .ProducesValidationProblem()
           .ProducesProblem(StatusCodes.Status422UnprocessableEntity);

    public static async Task<Results<Created<TransferDetails>, ProblemHttpResult>> HandleAsync(
        CreateTransferRequest request,
        HttpContext httpContext,
        SqlConnectionFactory db,
        CancellationToken cancellationToken)
    {
        var parameters = new DynamicParameters();
        parameters.Add("FromBranchId", request.FromBranchId);
        parameters.Add("ToBranchId", request.ToBranchId);
        parameters.Add("Lines", MovementLines.ToTableValuedParameter(request.Lines!));

        try
        {
            await using var connection = await db.OpenAsync(cancellationToken);
            await using var results = await connection.QueryMultipleAsync(new CommandDefinition(
                "dbo.Inventory_CreateTransfer", parameters, commandType: CommandType.StoredProcedure, cancellationToken: cancellationToken));

            var transfer = await Transfers.ReadAsync(results) ?? throw new InvalidOperationException("dbo.Inventory_CreateTransfer returned no transfer.");
            httpContext.Response.Headers.ETag = transfer.ETag;
            return TypedResults.Created($"/api/transfers/{transfer.Id}", transfer);
        }
        catch (SqlException exception) when (InventoryProblems.TryCreate(exception, out var problem))
        {
            return problem;
        }
    }
}
