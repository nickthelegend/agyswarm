@echo off
setlocal DisableDelayedExpansion
set "app=%~dp0dist\src\cli.js"
if not exist "%app%" goto build
set "runtime=%~dp0runtime\node.exe"
if exist "%runtime%" goto run
where.exe node.exe >nul 2>nul
if errorlevel 1 goto install
set "runtime=node.exe"
:run
"%runtime%" "%app%" %*
set "result=%errorlevel%"
if "%result%"=="0" exit /b 0
goto fail
:build
echo Build AgySwarm first with npm ci and npm run build. 1>&2
set "result=1"
goto fail
:install
echo Install Node.js 22.18+ or use the portable AgySwarm download. 1>&2
set "result=1"
:fail
if "%~1"=="" if not defined CI pause
exit /b %result%
