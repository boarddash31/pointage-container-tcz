@echo off
setlocal
cd /d "%~dp0.."
set "ZENATA_ROOT=%CD%"
"%ZENATA_ROOT%\_interne\node.exe" "%ZENATA_ROOT%\_interne\codeco-probe.cjs"
if errorlevel 2 goto deja_actif
if errorlevel 1 goto erreur
if not exist "%ZENATA_ROOT%\_interne\tools\setup\Pointage.Setup.dll" (
 echo Demarrer d'abord l'application avec DEMARRER-ZENATA.cmd.
 goto erreur
)
dotnet "%ZENATA_ROOT%\_interne\tools\setup\Pointage.Setup.dll" --start-codeco "%ZENATA_ROOT%"
if errorlevel 1 goto erreur
pause
exit /b 0
:deja_actif
echo API HTTP CODECO deja active. Utiliser son jeton existant dans la passerelle JMS.
pause
exit /b 0
:erreur
echo CODECO non demarre. Conserver le message affiche.
pause
exit /b 1
