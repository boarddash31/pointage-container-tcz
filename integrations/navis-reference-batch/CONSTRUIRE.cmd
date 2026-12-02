@echo off
setlocal
cd /d "%~dp0"
where mvn.cmd >nul 2>&1
if not "%ERRORLEVEL%"=="0" (
 echo Compilation des sources : installer un JDK17+ et Maven3.6.3+ autorises par votre IT.
 pause
 exit /b 1
)
call mvn.cmd -B clean verify
if not "%ERRORLEVEL%"=="0" (
 echo Compilation ou tests en echec. Aucun JAR runtime remplace.
 pause
 exit /b 1
)
copy /Y "%~dp0target\navis-reference-batch.jar" "%~dp0runtime\navis-reference-batch.jar" >nul
if not "%ERRORLEVEL%"=="0" exit /b 1
echo Compilation et controles reussis. JAR disponible dans runtime.
pause
exit /b 0
