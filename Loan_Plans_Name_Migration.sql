/* Adds a custom display name to each loan plan.
   Run once in the Green Finance database before saving named plans. */
IF COL_LENGTH('dbo.prefix_loans', 'plan_name') IS NULL
BEGIN
    ALTER TABLE dbo.prefix_loans
        ADD plan_name NVARCHAR(150) NULL;
END;
GO

UPDATE dbo.prefix_loans
SET plan_name = loan_type
WHERE plan_name IS NULL OR LTRIM(RTRIM(plan_name)) = N'';
GO

ALTER TABLE dbo.prefix_loans
    ALTER COLUMN plan_name NVARCHAR(150) NOT NULL;
GO
