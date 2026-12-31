/*
  Stores one row for each successful executive login.
  Run this script in the same database used by the Green Finance application.
*/

IF OBJECT_ID(N'dbo.executive_login_audit', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.executive_login_audit
    (
        login_id BIGINT IDENTITY(1,1) NOT NULL
            CONSTRAINT PK_executive_login_audit PRIMARY KEY,
        executive_id INT NOT NULL,
        username NVARCHAR(80) NOT NULL,
        login_time DATETIME2 NOT NULL
            CONSTRAINT DF_executive_login_audit_login_time DEFAULT SYSDATETIME(),
        ip_address NVARCHAR(64) NOT NULL,
        device NVARCHAR(500) NOT NULL
    );
END;
GO

IF OBJECT_ID(N'dbo.executive_login_audit', N'U') IS NOT NULL
   AND NOT EXISTS
   (
       SELECT 1
       FROM sys.indexes
       WHERE name = N'IX_executive_login_audit_executive_login_time'
         AND object_id = OBJECT_ID(N'dbo.executive_login_audit')
   )
BEGIN
    CREATE INDEX IX_executive_login_audit_executive_login_time
        ON dbo.executive_login_audit (executive_id, login_time DESC, login_id DESC);
END;
GO

-- Verify that the table exists.
SELECT OBJECT_ID(N'dbo.executive_login_audit', N'U') AS audit_table_id;
