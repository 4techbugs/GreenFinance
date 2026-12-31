/* Stores the payment channel and source account chosen for each loan. */
IF OBJECT_ID(N'dbo.added_loans', N'U') IS NOT NULL
   AND COL_LENGTH(N'dbo.added_loans', N'disbursement_mode') IS NULL
BEGIN
    ALTER TABLE dbo.added_loans ADD disbursement_mode NVARCHAR(10) NULL;
END;
GO

IF OBJECT_ID(N'dbo.added_loans', N'U') IS NOT NULL
   AND COL_LENGTH(N'dbo.added_loans', N'disbursement_account_id') IS NULL
BEGIN
    ALTER TABLE dbo.added_loans ADD disbursement_account_id INT NULL;
END;
GO
