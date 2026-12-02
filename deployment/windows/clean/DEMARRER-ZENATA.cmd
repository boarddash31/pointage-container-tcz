@echo off
setlocal
cd /d "%~dp0"
echo ZENATA - Version12
where dotnet.exe >nul 2>&1
if errorlevel 1 (
 echo Le SDK .NET10 deja utilise sur208 est requis pour ce dossier.
 goto erreur
)
"%~dp0_interne\node.exe" "%~dp0_interne\preparer-runtime.cjs" --prepare
if errorlevel 1 goto erreur
dotnet "%~dp0_interne\tools\setup\Pointage.Setup.dll" --prepare "%~dp0."
if errorlevel 1 goto erreur
if not exist "%~dp0logs" mkdir "%~dp0logs"
set "ZENATA_BACKEND_LOG=%~dp0logs\backend-%RANDOM%-%RANDOM%.log"
set "ASPNETCORE_URLS=http://127.0.0.1:19091"
set "ASPNETCORE_ENVIRONMENT=Production"
set "Logging__EventLog__LogLevel__Default=None"
echo Application : http://172.17.18.208:9091/
echo Journal : "%ZENATA_BACKEND_LOG%"
echo Garder cette console ouverte. Ctrl+C arrete Zenata.
pushd "%~dp0api"
dotnet Pointage.Api.dll >> "%ZENATA_BACKEND_LOG%" 2>&1
set "ZENATA_EXIT=%ERRORLEVEL%"
popd
if not "%ZENATA_EXIT%"=="0" goto erreur
pause
exit /b 0
:erreur
echo Demarrage non termine. Conserver le message et le journal indiques.
pause
exit /b 1
