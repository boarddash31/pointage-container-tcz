@echo off
set "CODECO_JAVA=java.exe"
if exist "%~dp0jre\bin\java.exe" set "CODECO_JAVA=%~dp0jre\bin\java.exe"
if defined JAVA_HOME if exist "%JAVA_HOME%\bin\java.exe" set "CODECO_JAVA=%JAVA_HOME%\bin\java.exe"
"%CODECO_JAVA%" -cp "%~dp0classes;%~dp0lib/*" GatewayJavaCheck
if errorlevel 1 (
 echo Java17 ou superieur complet requis. Utiliser le Java deja installe pour le batch Navis.
 echo Configurer JAVA_HOME vers cette installation si Java n'est pas trouve.
 exit /b 1
)
if /I "%~1"=="configure" exit /b 0
if exist "%~dp0..\..\_interne\preparer-jms.cjs" (
 "%~dp0..\..\_interne\node.exe" "%~dp0..\..\_interne\preparer-jms.cjs" "%~dp0..\.." >nul
 if errorlevel 1 exit /b 1
)
exit /b 0
