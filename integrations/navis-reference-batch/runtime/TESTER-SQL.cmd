@echo off
setlocal
cd /d "%~dp0"
call "%~dp0_JAVA.cmd"
if not "%ERRORLEVEL%"=="0" goto erreur
echo Controle SQL en lecture seule. Aucun import ni appel Navis.
"%REFERENCE_JAVA%" -jar "%~dp0navis-reference-batch.jar" --reference.mode=check-sql --spring.main.web-application-type=none
if not "%ERRORLEVEL%"=="0" goto erreur
pause
exit /b 0
:erreur
echo Controle non valide. Conserver Cible SQL, Utilisateur SQL et le code affiche.
pause
exit /b 1
