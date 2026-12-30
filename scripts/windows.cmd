@echo off
setlocal DisableDelayedExpansion
for /f "tokens=2 delims=:" %%C in ('chcp') do set "oldCP=%%C"
chcp 65001 >nul
for %%N in (node.exe) do set "nodePath=%%~$PATH:N"
if not defined nodePath goto portable
"%nodePath%" -e "if (+process.versions.node.split('.')[0] < 24) process.exit(1); require('node:sqlite')" >nul 2>&1
if errorlevel 1 goto portable
"%nodePath%" "%~dp0windows.mjs" "%~1"
goto done
:portable
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -File "%~dp0runtime.ps1" "%~1"
if errorlevel 1 echo Check Windows policy or install Node.js 24+ from https://nodejs.org/en/download and retry.
:done
set "result=%errorlevel%"
pause
if defined oldCP chcp %oldCP% >nul
exit /b %result%
