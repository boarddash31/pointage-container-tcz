@echo off
setlocal
cd /d "%~dp0"
call "%~dp0_JAVA.cmd" configure
if errorlevel 1 goto fin
"%CODECO_JAVA%" -cp "%~dp0classes;%~dp0lib/*" GatewayLauncher configure
:fin
pause
