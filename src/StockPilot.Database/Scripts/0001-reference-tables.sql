-- Reference (lookup) tables. Ids are stable and mirrored by C# enums; never renumber them.

CREATE TABLE dbo.MovementType
(
    MovementTypeId tinyint     NOT NULL CONSTRAINT PK_MovementType PRIMARY KEY,
    Name           varchar(20) NOT NULL CONSTRAINT UQ_MovementType_Name UNIQUE
);

INSERT dbo.MovementType (MovementTypeId, Name)
VALUES (1, 'Receipt'),
       (2, 'Sale'),
       (3, 'TransferOut'),
       (4, 'TransferIn'),
       (5, 'Adjustment');

CREATE TABLE dbo.TransferStatus
(
    TransferStatusId tinyint     NOT NULL CONSTRAINT PK_TransferStatus PRIMARY KEY,
    Name             varchar(20) NOT NULL CONSTRAINT UQ_TransferStatus_Name UNIQUE
);

INSERT dbo.TransferStatus (TransferStatusId, Name)
VALUES (1, 'Draft'),
       (2, 'InTransit'),
       (3, 'Received');

CREATE TABLE dbo.PurchaseOrderStatus
(
    PurchaseOrderStatusId tinyint     NOT NULL CONSTRAINT PK_PurchaseOrderStatus PRIMARY KEY,
    Name                  varchar(20) NOT NULL CONSTRAINT UQ_PurchaseOrderStatus_Name UNIQUE
);

INSERT dbo.PurchaseOrderStatus (PurchaseOrderStatusId, Name)
VALUES (1, 'Draft'),
       (2, 'Approved'),
       (3, 'PartiallyReceived'),
       (4, 'Received'),
       (5, 'Cancelled');
