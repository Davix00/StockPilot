using System.Data;
using System.Text.Json.Serialization;
using Dapper;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.Data.SqlClient;
using StockPilot.Api.Infrastructure;

namespace StockPilot.Api.Features.Inventory;

public sealed record TransferLineItem(int ProductId, string Sku, string Name, int Qty);

/// <param name="Version">Concurrency token (the row's rowversion), also sent as the ETag header. Send it back in If-Match to ship or receive.</param>
public sealed record TransferDetails(
    int Id,
    int FromBranchId,
    string FromBranchCode,
    string FromBranchName,
    int ToBranchId,
    string ToBranchCode,
    string ToBranchName,
    TransferStatus Status,
    DateTimeOffset CreatedAt,
    DateTimeOffset? ShippedAt,
    DateTimeOffset? ReceivedAt,
    string Version,
    IReadOnlyList<TransferLineItem> Lines)
{
    /// <summary>Strong entity tag: the quoted version.</summary>
    [JsonIgnore]
    public string ETag => $"\"{Version}\"";
}

/// <summary>Reads transfers and runs their status transitions (shared by the transfer endpoints).</summary>
internal static class Transfers
{
    private const int RowVersionLength = 8;

    /// <summary>Reads the two result sets of dbo.Inventory_GetTransfer (header, lines); null when the header is missing.</summary>
    public static async Task<TransferDetails?> ReadAsync(SqlMapper.GridReader results)
    {
        var header = await results.ReadSingleOrDefaultAsync<TransferRow>();
        var lines = (await results.ReadAsync<TransferLineItem>()).AsList();

        return header is null
            ? null
            : new TransferDetails(
                header.Id,
                header.FromBranchId,
                header.FromBranchCode,
                header.FromBranchName,
                header.ToBranchId,
                header.ToBranchCode,
                header.ToBranchName,
                header.Status,
                header.CreatedAt,
                header.ShippedAt,
                header.ReceivedAt,
                Convert.ToBase64String(header.RowVersion),
                lines);
    }

    /// <summary>
    /// Ships or receives a transfer with optimistic concurrency. The client sends back the ETag it read in If-Match:
    /// missing is 428, stale is 412, and a transition the status does not allow is 409. <c>If-Match: *</c> skips the version check.
    /// </summary>
    public static async Task<Results<Ok<TransferDetails>, ProblemHttpResult>> TransitionAsync(
        string procedure,
        int id,
        string? ifMatch,
        HttpContext httpContext,
        SqlConnectionFactory db,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(ifMatch))
        {
            return TypedResults.Problem(
                statusCode: StatusCodes.Status428PreconditionRequired,
                title: "Precondition required",
                detail: "Send the transfer's ETag in the If-Match header (GET /api/transfers/{id} returns it), or If-Match: * to skip the check.",
                type: "https://www.rfc-editor.org/rfc/rfc6585#section-3",
                extensions: ProblemCodes.Extensions("versionRequired"));
        }

        var parameters = new DynamicParameters();
        parameters.Add("TransferId", id);
        parameters.Add("RowVersion", ParseIfMatch(ifMatch), DbType.Binary, size: RowVersionLength);

        try
        {
            await using var connection = await db.OpenAsync(cancellationToken);
            await using var results = await connection.QueryMultipleAsync(new CommandDefinition(
                procedure, parameters, commandType: CommandType.StoredProcedure, cancellationToken: cancellationToken));

            var transfer = await ReadAsync(results) ?? throw new InvalidOperationException($"{procedure} returned no transfer.");
            httpContext.Response.Headers.ETag = transfer.ETag;
            return TypedResults.Ok(transfer);
        }
        catch (SqlException exception) when (InventoryProblems.TryCreate(exception, out var problem))
        {
            return problem;
        }
    }

    /// <summary>
    /// The rowversion in a strong ETag (quotes optional), null for <c>*</c>. Anything else (a weak or malformed tag,
    /// a list) cannot match a current version, so it becomes a version no row has and the procedure answers 412.
    /// </summary>
    private static byte[]? ParseIfMatch(string ifMatch)
    {
        var value = ifMatch.Trim();
        if (value == "*")
        {
            return null;
        }

        if (value.Length >= 2 && value[0] == '"' && value[^1] == '"')
        {
            value = value[1..^1];
        }

        var buffer = new byte[RowVersionLength];
        return Convert.TryFromBase64String(value, buffer, out var written) && written == RowVersionLength
            ? buffer
            : new byte[RowVersionLength];
    }

    private sealed record TransferRow(
        int Id,
        int FromBranchId,
        string FromBranchCode,
        string FromBranchName,
        int ToBranchId,
        string ToBranchCode,
        string ToBranchName,
        TransferStatus Status,
        DateTimeOffset CreatedAt,
        DateTimeOffset? ShippedAt,
        DateTimeOffset? ReceivedAt,
        byte[] RowVersion);
}
