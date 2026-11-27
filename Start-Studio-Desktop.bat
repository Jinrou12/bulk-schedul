@echo off
chcp 65001 >nul
title YouTube Studio Pro (Port 3005 + Clipper 5000 - Desktop Mode)
cd /d "%~dp0"

echo ====================================================================
echo   YouTube Studio Pro - 4-Stage Production & Silent Auto-Post
echo   Running on Windows Desktop so Chrome Login pops up immediately!
echo ====================================================================
echo.

REM 1. Stop any hidden AI server already holding Port 3005
for /f "tokens=5" %%a in ('netstat -ano ^| findstr ":3005 " ^| findstr "LISTENING"') do (
  echo [1/3] Closing previous background server on Port 3005 ^(PID %%a^)...
  taskkill /PID %%a /F >nul 2>&1
)

REM 2. Clean up any invisible Chrome processes stuck from hidden background runs (never touches visible Chrome!)
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$targets = Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*--remote-debugging-port=92*' -and $_.CommandLine -notlike '*--type=*' };" ^
  "foreach ($t in $targets) { $gp = Get-Process -Id $t.ProcessId -ErrorAction SilentlyContinue; if ($gp -and $gp.MainWindowHandle -eq [IntPtr]::Zero) { Stop-Process -Id $t.ProcessId -Force -ErrorAction SilentlyContinue } }"

REM 3. Ensure Khmer Video Clipper Pro (Port 5000) is running on 0.0.0.0:5000 for Stage 2 + LAN PCs
netstat -ano | findstr ":5000 " | findstr "LISTENING" >nul 2>&1
if errorlevel 1 (
  if exist "%~dp0..\Vdo to clip multi\api.py" (
    echo [2/3] Starting Khmer Video Clipper Pro ^(Port 5000 - LAN Ready^)...
    start "Khmer Video Clipper Pro (Port 5000)" /MIN cmd /c "python ""%~dp0scripts\run_clipper_lan.py"""
  )
) else (
  echo [2/3] Khmer Video Clipper Pro ^(Port 5000^) is already running.
)

timeout /t 1 /nobreak >nul
echo [3/3] Starting YouTube Studio Pro on http://localhost:3005 ^(LAN Ready 0.0.0.0:3005^)...
start "" "http://localhost:3005"
npm run dev -- -H 0.0.0.0 -p 3005
pause
