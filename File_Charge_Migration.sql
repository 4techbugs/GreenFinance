/* Run once in GreenFinanceDB to add file charges to existing loan records. */
IF COL_LENGTH(N'dbo.added_loans', N'file_charge') IS NULL
  ALTER TABLE dbo.added_loans
    ADD file_charge DECIMAL(18,2) NOT NULL
      CONSTRAINT DF_added_loans_file_charge DEFAULT (0) WITH VALUES;
