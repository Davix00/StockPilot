-- People who sign in to the API. In the core range because documents reference them (4008: who created and who
-- approved a purchase order), and scripts run in file-name order.

-- What a user may do. Ids are stable and mirrored by the C# enum UserRole; never renumber them.
CREATE TABLE dbo.UserRole
(
    UserRoleId tinyint     NOT NULL CONSTRAINT PK_UserRole PRIMARY KEY,
    Name       varchar(20) NOT NULL CONSTRAINT UQ_UserRole_Name UNIQUE
);

INSERT dbo.UserRole (UserRoleId, Name)
VALUES (1, 'Viewer'),
       (2, 'Buyer'),
       (3, 'Warehouse'),
       (4, 'Manager');

-- "User" is a reserved word in T-SQL. Users are deactivated, never deleted: documents keep pointing at them.
CREATE TABLE dbo.AppUser
(
    AppUserId    int IDENTITY(1, 1) NOT NULL CONSTRAINT PK_AppUser PRIMARY KEY,
    -- Names its collation so that sign-in and the unique constraint ignore case on every server.
    UserName     nvarchar(50) COLLATE Latin1_General_100_CI_AS NOT NULL CONSTRAINT UQ_AppUser_UserName UNIQUE,
    DisplayName  nvarchar(100)      NOT NULL,
    UserRoleId   tinyint            NOT NULL CONSTRAINT FK_AppUser_UserRole REFERENCES dbo.UserRole (UserRoleId),
    -- ASP.NET Core Identity's PasswordHasher format: algorithm, iterations, salt and hash in one base64 string.
    PasswordHash varchar(200)       NOT NULL,
    IsActive     bit                NOT NULL CONSTRAINT DF_AppUser_IsActive DEFAULT (1),
    CreatedAt    datetime2(0)       NOT NULL CONSTRAINT DF_AppUser_CreatedAt DEFAULT (SYSUTCDATETIME())
);
