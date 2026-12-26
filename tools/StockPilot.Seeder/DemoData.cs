using System.Data;
using Microsoft.Data.SqlClient;
using StockPilot.Database;

namespace StockPilot.Seeder;

/// <summary>
/// What the public demo adds to the seeded history, so no screen starts empty: a calculated plan, and purchase orders
/// and transfers in every status. Then it takes the baseline that the daily reset goes back to.
/// </summary>
internal static class DemoData
{
    /// <summary>
    /// Runs the application's own procedures, so every document obeys their rules, and then moves what they wrote from
    /// today to the last days of the history: a movement of today would move the end of the data, and with it every
    /// average and every default date of the screens.
    /// </summary>
    private const string DocumentsSql = """
        SET NOCOUNT ON;
        SET XACT_ABORT ON;

        DECLARE @Dc int = (SELECT BranchId FROM dbo.Branch WHERE IsDistributionCenter = 1);
        DECLARE @Buyer int = (SELECT AppUserId FROM dbo.AppUser WHERE UserName = N'buyer');
        DECLARE @Manager int = (SELECT AppUserId FROM dbo.AppUser WHERE UserName = N'manager');
        DECLARE @Warehouse int = (SELECT AppUserId FROM dbo.AppUser WHERE UserName = N'warehouse');
        DECLARE @Today date = SYSUTCDATETIME();
        DECLARE @LastMovementId bigint = (SELECT MAX(MovementId) FROM dbo.InventoryMovement);
        -- Later than every sale of the last day.
        DECLARE @ReceivedAt datetime2(0) = DATEADD(minute, 23 * 60 + 10, CAST(@LastDay AS datetime2(0)));
        DECLARE @ShippedAt datetime2(0) = DATEADD(minute, 10, @ReceivedAt);
        DECLARE @ArrivedAt datetime2(0) = DATEADD(minute, 20, @ReceivedAt);

        EXEC dbo.Abc_Classify @AsOf = @LastDay;
        EXEC dbo.Replenishment_Calculate @AsOf = @LastDay;

        BEGIN TRANSACTION;

        -- Purchase orders for the distribution center. StatusId is where each one ends.
        DECLARE @Order TABLE (Id int PRIMARY KEY, StatusId tinyint, CreatedDaysAgo int, ApprovedDaysAgo int, PurchaseOrderId int);
        INSERT @Order (Id, StatusId, CreatedDaysAgo, ApprovedDaysAgo)
        VALUES (1, 4, 24, 23), (2, 4, 19, 18), (3, 3, 15, 14), (4, 5, 12, NULL),
               (5, 2, 6, 5), (6, 2, 3, 2), (7, 1, 1, NULL), (8, 1, 0, NULL);

        -- Less than half of the suppliers, and half of what is suggested for each: the rest stays as suggestions.
        DECLARE @Supplier TABLE (Rank int PRIMARY KEY, SupplierId int);
        INSERT @Supplier (Rank, SupplierId)
        SELECT ROW_NUMBER() OVER (ORDER BY SUM(t.SuggestedQty * p.UnitCost) DESC, p.SupplierId), p.SupplierId
        FROM dbo.PurchaseTarget AS t
        JOIN dbo.Product AS p ON p.ProductId = t.ProductId
        WHERE t.BranchId = @Dc AND t.SuggestedQty > 0 AND p.IsActive = 1
        GROUP BY p.SupplierId;
        DECLARE @SupplierCount int = (SELECT CEILING(COUNT(*) * 0.4) FROM @Supplier);

        DECLARE @Used TABLE (ProductId int PRIMARY KEY);
        DECLARE @Lines dbo.PurchaseOrderLineList, @Receipt dbo.PurchaseOrderReceiptList;
        DECLARE @i int = 1, @Status tinyint, @SupplierId int, @DocumentId int;

        WHILE @i <= (SELECT COUNT(*) FROM @Order) AND @SupplierCount > 0
        BEGIN
            SELECT @Status = StatusId FROM @Order WHERE Id = @i;
            SELECT @SupplierId = SupplierId FROM @Supplier WHERE Rank = (@i - 1) % @SupplierCount + 1;

            DELETE @Lines;
            INSERT @Lines (ProductId, OrderedQty)
            SELECT TOP (30) ProductId, SuggestedQty
            FROM (SELECT t.ProductId, t.SuggestedQty,
                         ROW_NUMBER() OVER (ORDER BY t.SuggestedQty * p.UnitCost DESC, t.ProductId) AS Position,
                         COUNT(*) OVER () AS Suggested
                  FROM dbo.PurchaseTarget AS t
                  JOIN dbo.Product AS p ON p.ProductId = t.ProductId
                  WHERE t.BranchId = @Dc AND t.SuggestedQty > 0 AND p.IsActive = 1 AND p.SupplierId = @SupplierId
                    AND NOT EXISTS (SELECT 1 FROM @Used AS u WHERE u.ProductId = t.ProductId)) AS s
            WHERE Position <= CEILING(Suggested / 2.0)
            ORDER BY Position;

            IF EXISTS (SELECT 1 FROM @Lines)
            BEGIN
                INSERT @Used (ProductId) SELECT ProductId FROM @Lines;

                EXEC dbo.PurchaseOrders_Create @SupplierId = @SupplierId, @BranchId = @Dc, @Lines = @Lines, @UserId = @Buyer;
                SET @DocumentId = (SELECT MAX(PurchaseOrderId) FROM dbo.PurchaseOrder);
                UPDATE @Order SET PurchaseOrderId = @DocumentId WHERE Id = @i;

                IF @Status IN (2, 3, 4)
                    EXEC dbo.PurchaseOrders_Approve @PurchaseOrderId = @DocumentId, @UserId = @Manager;
                IF @Status = 5
                    EXEC dbo.PurchaseOrders_Cancel @PurchaseOrderId = @DocumentId, @UserId = @Buyer;
                IF @Status IN (3, 4)
                BEGIN
                    -- A partial receipt brings half of every line.
                    DELETE @Receipt;
                    INSERT @Receipt (ProductId, ReceivedQty)
                    SELECT ProductId, IIF(@Status = 4, OrderedQty, CEILING(OrderedQty / 2.0))
                    FROM dbo.PurchaseOrderLine
                    WHERE PurchaseOrderId = @DocumentId;
                    EXEC dbo.PurchaseOrders_Receive @PurchaseOrderId = @DocumentId, @Lines = @Receipt, @UserId = @Warehouse;
                END;
            END;

            SET @i += 1;
        END;

        -- Transfers from the distribution center to the stores that need most.
        DECLARE @Transfer TABLE (Id int PRIMARY KEY, StatusId tinyint, CreatedDaysAgo int, TransferId int);
        INSERT @Transfer (Id, StatusId, CreatedDaysAgo)
        VALUES (1, 3, 3), (2, 3, 2), (3, 2, 1), (4, 2, 1), (5, 1, 0);

        DECLARE @Store TABLE (Rank int PRIMARY KEY, BranchId int);
        INSERT @Store (Rank, BranchId)
        SELECT ROW_NUMBER() OVER (ORDER BY SUM(t.SuggestedQty) DESC, t.BranchId), t.BranchId
        FROM dbo.PurchaseTarget AS t
        WHERE t.BranchId <> @Dc
        GROUP BY t.BranchId;

        DECLARE @TransferLines dbo.Inventory_MovementLineList, @StoreId int;
        SET @i = 1;
        WHILE @i <= (SELECT COUNT(*) FROM @Transfer)
        BEGIN
            SELECT @Status = StatusId FROM @Transfer WHERE Id = @i;
            SELECT @StoreId = BranchId FROM @Store WHERE Rank = (@i - 1) % (SELECT COUNT(*) FROM @Store) + 1;

            DELETE @TransferLines;
            INSERT @TransferLines (ProductId, Qty)
            SELECT TOP (12) t.ProductId, t.SuggestedQty
            FROM dbo.PurchaseTarget AS t
            JOIN dbo.Product AS p ON p.ProductId = t.ProductId AND p.IsActive = 1
            JOIN dbo.Stock AS s ON s.BranchId = @Dc AND s.ProductId = t.ProductId
            WHERE t.BranchId = @StoreId AND t.SuggestedQty > 0
              -- Enough for every transfer that could ask for it.
              AND s.OnHand >= 5 * t.SuggestedQty
            ORDER BY t.SuggestedQty DESC, t.ProductId;

            IF EXISTS (SELECT 1 FROM @TransferLines)
            BEGIN
                EXEC dbo.Inventory_CreateTransfer @FromBranchId = @Dc, @ToBranchId = @StoreId, @Lines = @TransferLines;
                SET @DocumentId = (SELECT MAX(TransferId) FROM dbo.Transfer);
                UPDATE @Transfer SET TransferId = @DocumentId WHERE Id = @i;
                IF @Status IN (2, 3)
                    EXEC dbo.Inventory_ShipTransfer @TransferId = @DocumentId;
                IF @Status = 3
                    EXEC dbo.Inventory_ReceiveTransfer @TransferId = @DocumentId;
            END;

            SET @i += 1;
        END;

        -- From today to the last days of the history.
        UPDATE po
        SET CreatedAt = d.CreatedAt,
            ApprovedAt = IIF(po.ApprovedAt IS NULL, NULL, d.ApprovedAt),
            ExpectedDate = DATEADD(day, DATEDIFF(day, @Today, ISNULL(d.ApprovedAt, d.CreatedAt)), po.ExpectedDate)
        FROM dbo.PurchaseOrder AS po
        JOIN @Order AS o ON o.PurchaseOrderId = po.PurchaseOrderId
        CROSS APPLY (SELECT DATEADD(minute, 15 * 60 + 7 * o.Id, CAST(DATEADD(day, -o.CreatedDaysAgo, @LastDay) AS datetime2(0))) AS CreatedAt,
                            DATEADD(minute, 16 * 60 + 5 * o.Id, CAST(DATEADD(day, -o.ApprovedDaysAgo, @LastDay) AS datetime2(0))) AS ApprovedAt) AS d;

        UPDATE e
        SET OccurredAt = CASE e.PurchaseOrderEventTypeId
                             WHEN 1 THEN po.CreatedAt
                             WHEN 3 THEN po.ApprovedAt
                             WHEN 4 THEN @ReceivedAt
                             ELSE DATEADD(hour, 20, po.CreatedAt)
                         END
        FROM dbo.PurchaseOrderEvent AS e
        JOIN dbo.PurchaseOrder AS po ON po.PurchaseOrderId = e.PurchaseOrderId;

        UPDATE t
        SET CreatedAt = DATEADD(minute, 17 * 60 + 3 * x.Id, CAST(DATEADD(day, -x.CreatedDaysAgo, @LastDay) AS datetime2(0))),
            ShippedAt = IIF(t.ShippedAt IS NULL, NULL, @ShippedAt),
            ReceivedAt = IIF(t.ReceivedAt IS NULL, NULL, @ArrivedAt)
        FROM dbo.Transfer AS t
        JOIN @Transfer AS x ON x.TransferId = t.TransferId;

        UPDATE dbo.InventoryMovement
        SET OccurredAt = CASE MovementTypeId WHEN 1 THEN @ReceivedAt WHEN 3 THEN @ShippedAt ELSE @ArrivedAt END
        WHERE MovementId > @LastMovementId;

        UPDATE s
        SET UpdatedAt = m.OccurredAt
        FROM dbo.Stock AS s
        JOIN (SELECT BranchId, ProductId, MAX(OccurredAt) AS OccurredAt
              FROM dbo.InventoryMovement
              WHERE MovementId > @LastMovementId
              GROUP BY BranchId, ProductId) AS m
          ON m.BranchId = s.BranchId AND m.ProductId = s.ProductId;

        -- Days without stock after the history; and the last day itself for what was restocked on it.
        DELETE sd
        FROM dbo.StockoutDay AS sd
        WHERE sd.StockoutDate > @LastDay
           OR (sd.StockoutDate = @LastDay
               AND EXISTS (SELECT 1
                           FROM dbo.InventoryMovement AS m
                           WHERE m.MovementId > @LastMovementId AND m.Qty > 0
                             AND m.BranchId = sd.BranchId AND m.ProductId = sd.ProductId));

        COMMIT TRANSACTION;

        -- Again, with the orders and the transfers in it: nothing shows as changed since the calculation.
        EXEC dbo.Replenishment_Calculate @AsOf = @LastDay;
        """;

    public static async Task AddAsync(SqlConnection connection, DateOnly lastDay, CancellationToken cancellationToken)
    {
        await using (var documents = connection.CreateCommand())
        {
            documents.CommandText = DocumentsSql;
            documents.CommandTimeout = 300;
            documents.Parameters.Add("@LastDay", SqlDbType.Date).Value = lastDay;
            await documents.ExecuteNonQueryAsync(cancellationToken);
        }

        await using var baseline = connection.CreateCommand();
        baseline.CommandText = "demo.CaptureBaseline";
        baseline.CommandType = CommandType.StoredProcedure;
        baseline.CommandTimeout = 300;
        baseline.Parameters.Add("@Day", SqlDbType.Date).Value = DemoDay.At(DateTimeOffset.UtcNow);
        await baseline.ExecuteNonQueryAsync(cancellationToken);
    }
}
