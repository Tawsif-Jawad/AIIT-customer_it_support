@echo off
rem Double-click to start the AIIT server on this computer and open it in the browser.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-aiit-server.ps1" %*
if errorlevel 1 pause
