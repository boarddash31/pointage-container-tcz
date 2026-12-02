@echo off
setlocal
cd /d "%~dp0"
call "%~dp0_JAVA.cmd"
if not "%ERRORLEVEL%"=="0" goto erreur
echo API locale : http://127.0.0.1:9092/api/reference/status
echo Garder cette console ouverte pour l'execution planifiee. Ctrl+C arrete le batch.
"%REFERENCE_JAVA%" -jar "%~dp0navis-reference-batch.jar"
if not "%ERRORLEVEL%"=="0" goto erreur
exit /b 0
:erreur
echo Demarrage interrompu. Consulter logs\navis-reference.log.
pause
exit /b 1
