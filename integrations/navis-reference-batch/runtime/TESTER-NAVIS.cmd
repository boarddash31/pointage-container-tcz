@echo off
setlocal
cd /d "%~dp0"
call "%~dp0_JAVA.cmd"
if not "%ERRORLEVEL%"=="0" goto erreur
echo Lecture Navis uniquement. Aucune connexion SQL ni modification de donnees.
"%REFERENCE_JAVA%" -jar "%~dp0navis-reference-batch.jar" --reference.mode=check-source --spring.main.web-application-type=none
if not "%ERRORLEVEL%"=="0" goto erreur
pause
exit /b 0
:erreur
echo Controle non valide. Consulter logs\navis-reference.log.
pause
exit /b 1
