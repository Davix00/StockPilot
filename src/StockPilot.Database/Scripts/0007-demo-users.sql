-- Marks the public demo users, so the API can refuse them when the demo is off (setting Demo:Enabled).
ALTER TABLE dbo.AppUser ADD
    IsDemo bit NOT NULL CONSTRAINT DF_AppUser_IsDemo DEFAULT (0);
GO

-- Databases seeded before this script. The display name is checked too, so a real user called "manager" is left alone.
UPDATE u
SET IsDemo = 1
FROM dbo.AppUser AS u
JOIN (VALUES (N'viewer', N'Priya Nolan'),
             (N'buyer', N'Marcus Bell'),
             (N'warehouse', N'Rosa Delgado'),
             (N'manager', N'Helen Ortiz')) AS demo (UserName, DisplayName)
  ON demo.UserName = u.UserName AND demo.DisplayName = u.DisplayName;
