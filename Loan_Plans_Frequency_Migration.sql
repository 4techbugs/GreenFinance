/* Adds repayment frequency settings to Loan Plans. Run in the Green Finance database. */
IF COL_LENGTH('dbo.prefix_loans', 'frequency') IS NULL
BEGIN
    ALTER TABLE dbo.prefix_loans
        ADD frequency NVARCHAR(20) NOT NULL
            CONSTRAINT DF_prefix_loans_frequency DEFAULT N'daily' WITH VALUES;
END;
GO

IF COL_LENGTH('dbo.prefix_loans', 'custom_days') IS NULL
BEGIN
    ALTER TABLE dbo.prefix_loans
        ADD custom_days INT NULL;
END;
GO
