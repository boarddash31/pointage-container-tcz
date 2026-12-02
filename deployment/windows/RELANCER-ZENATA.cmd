@echo off
setlocal
cd /d "%~dp0"
echo ZENATA - Controle des ports et relance du dossier actuel
echo Aucun changement SQL, de compte, de configuration ou de programmation.
if not exist "%~dp0node.exe" goto incomplet
if not exist "%~dp0reparer-demarrage.cjs" goto incomplet
"%~dp0node.exe" "%~dp0reparer-demarrage.cjs" --repair "%~dp0."
set "ZENATA_REPAIR_EXIT=%ERRORLEVEL%"
if "%ZENATA_REPAIR_EXIT%"=="2" (
 pause
 exit /b 0
)
if not "%ZENATA_REPAIR_EXIT%"=="0" (
 echo Controle interrompu. Conserver le message ci-dessus et le journal backend.
 pause
 exit /b 1
)
call "%~dp0DEMARRER-ZENATA.cmd"
exit /b %ERRORLEVEL%
:incomplet
echo Copier les deux fichiers a cote de DEMARRER-ZENATA.cmd dans votre dossier applicatif.
pause
exit /b 1
