@echo off
setlocal
cd /d "%~dp0"
echo TEST POSTMAN CODECO - ZPS
echo Dossier utilise : "%~dp0"
if not exist "%~dp0node.exe" (
 echo Copier TOUT le CONTENU du correctif dans le dossier de DEMARRER-ZENATA.cmd actuellement utilise sur208.
 goto erreur
)
if not exist "%~dp0LANCER-CODECO-HTTP-SQL.cmd" (
 echo Lanceur CODECO absent dans ce dossier. Utiliser le runtime complet deja configure.
 goto erreur
)
"%~dp0node.exe" "%~dp0preparer-codeco-postman.cjs"
if not "%ERRORLEVEL%"=="0" goto erreur
echo Laisser l'application Zenata en fonctionnement, dans la meme session Windows.
call "%~dp0LANCER-CODECO-HTTP-SQL.cmd"
exit /b %ERRORLEVEL%
:erreur
echo Aucun changement de connexion SQL, aucune compilation ni publication JMS effectuee par ce controle.
pause
exit /b 1
