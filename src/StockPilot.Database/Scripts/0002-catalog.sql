-- Catalog: the chain (zones, branches), suppliers and the products it sells.

CREATE TABLE dbo.Zone
(
    ZoneId int IDENTITY(1, 1) NOT NULL CONSTRAINT PK_Zone PRIMARY KEY,
    Code   varchar(10)        NOT NULL CONSTRAINT UQ_Zone_Code UNIQUE,
    Name   nvarchar(100)      NOT NULL CONSTRAINT UQ_Zone_Name UNIQUE
);

CREATE TABLE dbo.Branch
(
    BranchId             int IDENTITY(1, 1) NOT NULL CONSTRAINT PK_Branch PRIMARY KEY,
    Code                 varchar(10)        NOT NULL CONSTRAINT UQ_Branch_Code UNIQUE,
    Name                 nvarchar(100)      NOT NULL,
    ZoneId               int                NOT NULL CONSTRAINT FK_Branch_Zone REFERENCES dbo.Zone (ZoneId),
    City                 nvarchar(100)      NOT NULL,
    StateCode            char(2)            NOT NULL,
    IsDistributionCenter bit                NOT NULL CONSTRAINT DF_Branch_IsDistributionCenter DEFAULT (0)
);

CREATE INDEX IX_Branch_ZoneId ON dbo.Branch (ZoneId);

-- The chain runs a single distribution center (DC). This enforces "at most one".
CREATE UNIQUE INDEX UX_Branch_SingleDistributionCenter
    ON dbo.Branch (IsDistributionCenter)
    WHERE IsDistributionCenter = 1;

CREATE TABLE dbo.Supplier
(
    SupplierId   int IDENTITY(1, 1) NOT NULL CONSTRAINT PK_Supplier PRIMARY KEY,
    Code         varchar(10)        NOT NULL CONSTRAINT UQ_Supplier_Code UNIQUE,
    Name         nvarchar(150)      NOT NULL CONSTRAINT UQ_Supplier_Name UNIQUE,
    Origin       char(2)            NOT NULL CONSTRAINT CK_Supplier_Origin CHECK (Origin IN ('MX', 'US', 'CN')),
    LeadTimeDays int                NOT NULL CONSTRAINT CK_Supplier_LeadTimeDays CHECK (LeadTimeDays BETWEEN 1 AND 365)
);

CREATE TABLE dbo.ProductLine
(
    LineId int IDENTITY(1, 1) NOT NULL CONSTRAINT PK_ProductLine PRIMARY KEY,
    Code   varchar(10)        NOT NULL CONSTRAINT UQ_ProductLine_Code UNIQUE,
    Name   nvarchar(100)      NOT NULL CONSTRAINT UQ_ProductLine_Name UNIQUE
);

CREATE TABLE dbo.Product
(
    ProductId  int IDENTITY(1, 1) NOT NULL CONSTRAINT PK_Product PRIMARY KEY,
    Sku        varchar(20)        NOT NULL CONSTRAINT UQ_Product_Sku UNIQUE,
    Name       nvarchar(200)      NOT NULL,
    LineId     int                NOT NULL CONSTRAINT FK_Product_ProductLine REFERENCES dbo.ProductLine (LineId),
    SupplierId int                NOT NULL CONSTRAINT FK_Product_Supplier REFERENCES dbo.Supplier (SupplierId),
    UnitCost   decimal(19, 4)     NOT NULL CONSTRAINT CK_Product_UnitCost CHECK (UnitCost > 0),
    CreatedAt  datetime2(0)       NOT NULL CONSTRAINT DF_Product_CreatedAt DEFAULT (SYSUTCDATETIME()),
    IsActive   bit                NOT NULL CONSTRAINT DF_Product_IsActive DEFAULT (1)
);

CREATE INDEX IX_Product_LineId ON dbo.Product (LineId);
CREATE INDEX IX_Product_SupplierId ON dbo.Product (SupplierId);
