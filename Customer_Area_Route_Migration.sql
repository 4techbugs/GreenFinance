/* Adds an optional area/route label for customer route planning. */
IF COL_LENGTH('dbo.profiles', 'route_name') IS NULL
BEGIN
    ALTER TABLE dbo.profiles
        ADD route_name NVARCHAR(150) NULL;
END;
GO
