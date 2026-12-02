@echo off
setlocal
cd /d "%~dp0"
call "%~dp0_JAVA.cmd"
if not "%ERRORLEVEL%"=="0" goto erreur
echo Import Navis vers le referentiel SQL toszps. Les TC absents sont conserves.
"%REFERENCE_JAVA%" -jar "%~dp0navis-reference-batch.jar" --reference.mode=once --spring.main.web-application-type=none
if not "%ERRORLEVEL%"=="0" goto erreur
pause
exit /b 0
:erreur
echo Import non valide. Le lot n'est pas publie. Consulter logs\navis-reference.log.
pause
exit /b 1
