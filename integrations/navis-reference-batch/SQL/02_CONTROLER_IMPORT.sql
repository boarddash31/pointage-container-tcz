USE [toszps];
SET NOCOUNT ON;
SELECT COUNT_BIG(*) AS tcs_connus,MIN(first_seen_at_utc) AS premier_import_utc,MAX(last_seen_at_utc) AS derniere_observation_utc FROM dbo.container_reference;
SELECT TOP(20) * FROM dbo.container_reference_imports ORDER BY fetched_at_utc DESC;
SELECT line_operator,length_feet,COUNT_BIG(*) AS tcs_connus FROM dbo.container_reference GROUP BY line_operator,length_feet ORDER BY line_operator,length_feet;
SELECT TOP(50) * FROM dbo.container_reference_changes ORDER BY id DESC;
-- Codes Navis qui demanderont une correspondance avant le futur controle dans Zenata.
SELECT DISTINCT r.line_operator FROM dbo.container_reference r WHERE NOT EXISTS(SELECT 1 FROM dbo.armateurs a WHERE a.id=r.line_operator) ORDER BY r.line_operator;
