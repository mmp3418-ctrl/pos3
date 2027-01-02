@echo off
setlocal
set "TARGET=%LOCALAPPDATA%\Cafe7070PrintAgent"
set "EXE=%TARGET%\Cafe7070PrintAgent.exe"
set "CSC=%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if not exist "%CSC%" set "CSC=%WINDIR%\Microsoft.NET\Framework\v4.0.30319\csc.exe"
if not exist "%CSC%" (
  echo .NET Framework 4 was not found on this computer.
  pause
  exit /b 1
)
taskkill /f /im Cafe7070PrintAgent.exe >nul 2>&1
if not exist "%TARGET%" mkdir "%TARGET%"
ping -n 2 127.0.0.1 >nul
"%CSC%" /nologo /target:winexe /optimize+ /codepage:65001 /out:"%EXE%" /r:System.Web.Extensions.dll "%~dp0PrintAgent.cs"
if errorlevel 1 (
  echo The print agent could not be built.
  pause
  exit /b 1
)
reg add "HKCU\Software\Microsoft\Windows\CurrentVersion\Run" /v Cafe7070PrintAgent /t REG_SZ /d "\"%EXE%\"" /f >nul
start "" "%EXE%" --installed
