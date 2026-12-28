@echo off
rem Click to open AIIT for this computer: starts the AIIT agent when it is stopped, then opens Ask AIIT signed in and pinned
rem to this PC. Also shows AIIT in the system tray with the Live Server controls; when it is already there, no second icon.
start "" powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "%~dp0aiit-tray.ps1" -OpenPortal
