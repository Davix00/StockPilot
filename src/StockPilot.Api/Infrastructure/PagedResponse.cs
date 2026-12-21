namespace StockPilot.Api.Infrastructure;

/// <summary>Envelope for paginated list endpoints. <see cref="Page"/> is 1-based.</summary>
public sealed record PagedResponse<T>(IReadOnlyList<T> Items, int Page, int PageSize, int TotalCount)
{
    public int TotalPages => TotalCount == 0 ? 0 : (TotalCount + PageSize - 1) / PageSize;
}
