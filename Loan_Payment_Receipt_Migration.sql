/*
  Stores EMI and penalty separately for each successful customer receipt.
  Run once in the Green Finance application database if the app cannot create
  its payment-owned tables automatically.
*/

IF OBJECT_ID(N'dbo.tb_loan_payment_receipt', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.tb_loan_payment_receipt
    (
        receipt_id BIGINT IDENTITY(1,1) NOT NULL
            CONSTRAINT PK_tb_loan_payment_receipt PRIMARY KEY,
        payment_id BIGINT NOT NULL,
        loan_id NVARCHAR(50) NOT NULL,
        receipt_date DATE NOT NULL,
        emi_amount DECIMAL(18,2) NOT NULL
            CONSTRAINT DF_tb_loan_payment_receipt_emi DEFAULT (0),
        penalty_amount DECIMAL(18,2) NOT NULL
            CONSTRAINT DF_tb_loan_payment_receipt_penalty DEFAULT (0),
        discount_amount DECIMAL(18,2) NOT NULL
            CONSTRAINT DF_tb_loan_payment_receipt_discount DEFAULT (0),
        received_by INT NOT NULL,
        created_at DATETIME2 NOT NULL
            CONSTRAINT DF_tb_loan_payment_receipt_created DEFAULT SYSDATETIME()
    );
END;
GO

IF NOT EXISTS
(
    SELECT 1
    FROM sys.indexes
    WHERE name = N'IX_tb_loan_payment_receipt_date_user'
      AND object_id = OBJECT_ID(N'dbo.tb_loan_payment_receipt')
)
BEGIN
    CREATE INDEX IX_tb_loan_payment_receipt_date_user
        ON dbo.tb_loan_payment_receipt (receipt_date, received_by);
END;
GO
