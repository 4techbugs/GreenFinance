/* Add Date of Birth for customer profiles. Existing age values remain intact. */
IF OBJECT_ID(N'dbo.profiles', N'U') IS NOT NULL
   AND COL_LENGTH(N'dbo.profiles', N'date_of_birth') IS NULL
BEGIN
    ALTER TABLE dbo.profiles ADD date_of_birth DATE NULL;
END;
GO
