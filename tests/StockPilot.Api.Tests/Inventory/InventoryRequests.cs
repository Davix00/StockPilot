using System.Net;
using System.Net.Http.Json;
using Dapper;
using StockPilot.Api.Features.Inventory;

namespace StockPilot.Api.Tests.Inventory;

/// <summary>Request shortcuts shared by the Inventory tests.</summary>
internal static class InventoryRequests
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    public static Task<HttpResponseMessage> PostMovementsAsync(
        this HttpClient client, int branchId, DirectMovementType type, DateTimeOffset? occurredAt, params MovementLine[] lines) =>
        client.PostAsJsonAsync("/api/movements", new PostMovementsRequest(branchId, type, occurredAt, null, lines), Ct);

    /// <summary>Posts movements that must succeed and returns them.</summary>
    public static async Task<PostedMovements> PostMovementsOkAsync(
        this HttpClient client, int branchId, DirectMovementType type, DateTimeOffset? occurredAt, params MovementLine[] lines)
    {
        var response = await client.PostMovementsAsync(branchId, type, occurredAt, lines);
        return await response.ShouldBeCreatedAsync<PostedMovements>();
    }

    public static async Task<T> ShouldBeCreatedAsync<T>(this HttpResponseMessage response)
    {
        Assert.True(response.StatusCode == HttpStatusCode.Created, $"Expected 201, got {(int)response.StatusCode}: {await response.Content.ReadAsStringAsync(Ct)}");
        var body = await response.Content.ReadFromJsonAsync<T>(Ct);
        Assert.NotNull(body);
        return body;
    }

    public static Task<HttpResponseMessage> CreateTransferAsync(this HttpClient client, int fromBranchId, int toBranchId, params MovementLine[] lines) =>
        client.PostAsJsonAsync("/api/transfers", new CreateTransferRequest(fromBranchId, toBranchId, lines), Ct);

    public static async Task<TransferDetails> CreateTransferOkAsync(this HttpClient client, int fromBranchId, int toBranchId, params MovementLine[] lines)
    {
        var response = await client.CreateTransferAsync(fromBranchId, toBranchId, lines);
        return await response.ShouldBeCreatedAsync<TransferDetails>();
    }

    /// <summary>POST /api/transfers/{id}/{action} with an optional If-Match header (send the ETag as returned, quotes included).</summary>
    public static Task<HttpResponseMessage> TransitionAsync(this HttpClient client, int transferId, string action, string? ifMatch)
    {
        var request = new HttpRequestMessage(HttpMethod.Post, $"/api/transfers/{transferId}/{action}");
        if (ifMatch is not null)
        {
            request.Headers.TryAddWithoutValidation("If-Match", ifMatch);
        }

        return client.SendAsync(request, Ct);
    }

    public static async Task<IReadOnlyList<(byte Type, int Qty)>> TransferMovementsAsync(this InventoryFixture fixture, int transferId)
    {
        await using var connection = await fixture.OpenConnectionAsync();
        var rows = await connection.QueryAsync<(byte, int)>(new CommandDefinition(
            "SELECT MovementTypeId, Qty FROM dbo.InventoryMovement WHERE TransferId = @transferId ORDER BY MovementTypeId, ProductId;",
            new { transferId },
            cancellationToken: Ct));
        return rows.AsList();
    }
}
