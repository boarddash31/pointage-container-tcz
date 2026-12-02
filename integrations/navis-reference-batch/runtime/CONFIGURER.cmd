@echo off
setlocal
cd /d "%~dp0"
call "%~dp0_JAVA.cmd"
if not "%ERRORLEVEL%"=="0" goto erreur
if "%~1"=="" (
 "%REFERENCE_JAVA%" -jar "%~dp0navis-reference-batch.jar" --configure
) else (
 "%REFERENCE_JAVA%" -jar "%~dp0navis-reference-batch.jar" --configure --reuse-freepool "%~f1"
)
if not "%ERRORLEVEL%"=="0" goto erreur
pause
exit /b 0
:erreur
echo Configuration non terminee. Conserver le message affiche. Aucun mot de passe dans le chat.
pause
exit /b 1
