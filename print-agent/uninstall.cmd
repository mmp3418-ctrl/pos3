@echo off
taskkill /f /im Cafe7070PrintAgent.exe >nul 2>&1
reg delete "HKCU\Software\Microsoft\Windows\CurrentVersion\Run" /v Cafe7070PrintAgent /f >nul 2>&1
ping -n 2 127.0.0.1 >nul
if exist "%LOCALAPPDATA%\Cafe7070PrintAgent" rmdir /s /q "%LOCALAPPDATA%\Cafe7070PrintAgent"
echo The print agent was removed.
pause
