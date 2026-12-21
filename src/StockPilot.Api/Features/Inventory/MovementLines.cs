using System.ComponentModel.DataAnnotations;
using System.Data;
using Dapper;

namespace StockPilot.Api.Features.Inventory;

/// <summary>A product and a quantity, used by movement and transfer requests.</summary>
public sealed record MovementLine(
    [property: Range(1, int.MaxValue)] int ProductId,
    [property: Range(-MovementLines.MaxQty, MovementLines.MaxQty)] int Qty);

internal static class MovementLines
{
    public const int MaxLines = 500;
    public const int MaxQty = 1_000_000;

    /// <summary>The lines as a dbo.Inventory_MovementLineList table-valued parameter.</summary>
    public static SqlMapper.ICustomQueryParameter ToTableValuedParameter(IEnumerable<MovementLine> lines)
    {
        // Dapper streams the table when the command runs, so it is not disposed here (DataTable holds no unmanaged resources).
        var table = new DataTable();
        table.Columns.Add("ProductId", typeof(int));
        table.Columns.Add("Qty", typeof(int));
        foreach (var line in lines)
        {
            table.Rows.Add(line.ProductId, line.Qty);
        }

        return table.AsTableValuedParameter("dbo.Inventory_MovementLineList");
    }

    /// <summary>Validation errors for lines that repeat a product: each product goes on one line.</summary>
    public static IEnumerable<ValidationResult> ValidateDistinctProducts(IReadOnlyList<MovementLine>? lines, string memberName)
    {
        if (lines is null)
        {
            yield break;
        }

        var duplicates = lines.GroupBy(l => l.ProductId).Where(g => g.Count() > 1).Select(g => g.Key).Order().ToList();
        if (duplicates.Count > 0)
        {
            yield return new ValidationResult(
                $"Each product can appear on one line only. Repeated product id(s): {string.Join(", ", duplicates)}.",
                [memberName]);
        }
    }
}
