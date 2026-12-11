@echo off
setlocal
if not exist "%~dp0JMS\classes\GatewayLauncher.class" goto incomplet
"%~dp0..\_interne\node.exe" "%~dp0..\_interne\preparer-jms.cjs" "%~dp0.."
if errorlevel 1 goto configuration
if not exist "%~dp0JMS\gateway.properties" goto configuration
pushd "%~dp0JMS"
call "%~dp0JMS\3-DEMARRER-PASSERELLE-JMS.cmd"
set "ZENATA_JMS_EXIT=%ERRORLEVEL%"
popd
exit /b %ZENATA_JMS_EXIT%
:incomplet
echo Dossier EDI\JMS incomplet. Extraire le dossier ZENATA complet.
pause
exit /b 1
:configuration
echo Configuration non terminee. Utiliser EDI\JMS\1-CONFIGURER-JMS.cmd ou extraire le dossier complet.
pause
exit /b 1
