/* Run once in GreenFinanceDB before using the enhanced profile and loan forms. */
IF COL_LENGTH(N'dbo.profiles', N'payer_location') IS NULL
  ALTER TABLE dbo.profiles ADD payer_location NVARCHAR(20) NULL;
IF COL_LENGTH(N'dbo.profiles', N'other_document') IS NULL
  ALTER TABLE dbo.profiles ADD other_document NVARCHAR(MAX) NULL;
IF COL_LENGTH(N'dbo.added_loans', N'remarks') IS NULL
  ALTER TABLE dbo.added_loans ADD remarks NVARCHAR(2000) NULL;
IF COL_LENGTH(N'dbo.added_loans', N'created_by') IS NULL
  ALTER TABLE dbo.added_loans ADD created_by INT NULL;
IF COL_LENGTH(N'dbo.added_loans', N'reference_id') IS NULL
  ALTER TABLE dbo.added_loans ADD reference_id NVARCHAR(50) NULL;
IF COL_LENGTH(N'dbo.added_loans', N'reference_remark') IS NULL
  ALTER TABLE dbo.added_loans ADD reference_remark NVARCHAR(1000) NULL;
IF COL_LENGTH(N'dbo.added_loans', N'approved_by') IS NULL
  ALTER TABLE dbo.added_loans ADD approved_by INT NULL;
IF COL_LENGTH(N'dbo.added_loans', N'approved_at') IS NULL
  ALTER TABLE dbo.added_loans ADD approved_at DATETIME2 NULL;
IF OBJECT_ID(N'dbo.loan_type_options', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.loan_type_options (
    loan_type NVARCHAR(200) NOT NULL PRIMARY KEY,
    created_at DATETIME2 NOT NULL CONSTRAINT DF_loan_type_options_created DEFAULT SYSDATETIME()
  );
END;
