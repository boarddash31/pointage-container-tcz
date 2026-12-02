@echo off
set "REFERENCE_JAVA=java.exe"
if exist "%~dp0jre\bin\java.exe" set "REFERENCE_JAVA=%~dp0jre\bin\java.exe"
if defined JAVA_HOME if exist "%JAVA_HOME%\bin\java.exe" set "REFERENCE_JAVA=%JAVA_HOME%\bin\java.exe"
"%REFERENCE_JAVA%" -version >nul 2>&1
if not "%ERRORLEVEL%"=="0" (
 echo Java17 ou superieur requis. Configurer JAVA_HOME vers votre installation Java.
 exit /b 1
)
"%REFERENCE_JAVA%" --list-modules 2>nul | findstr /B /C:"java.instrument@" >nul
if not "%ERRORLEVEL%"=="0" (
 echo Ce Java est incomplet. Utiliser un JDK17+ complet via JAVA_HOME.
 exit /b 1
)
exit /b 0
