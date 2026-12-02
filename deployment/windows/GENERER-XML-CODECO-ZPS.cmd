@echo off
setlocal
cd /d "%~dp0"
echo TEST LOCAL CODECO ZPS - GENERATION XML
if not exist "%~dp0node.exe" (
 echo Copier le CONTENU de ce kit dans le dossier du runtime Zenata contenant node.exe et DEMARRER-ZENATA.cmd.
 pause
 exit /b 1
)
"%~dp0node.exe" "%~dp0tester-api-codeco.cjs"
set "CODECO_TEST_EXIT=%ERRORLEVEL%"
pause
exit /b %CODECO_TEST_EXIT%
