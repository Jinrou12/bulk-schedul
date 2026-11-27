@echo off
chcp 65001 >nul
title Stop Silent PC Server (Port 3005 + Clipper 5000)
cd /d "%~dp0"

echo ====================================================================
echo   Stopping Silent PC Server (Port 3005 + Clipper Pro Port 5000)
echo ====================================================================
echo.

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$runners = Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and ($_.CommandLine -like '*silent-server-runner.ps1*' -or $_.CommandLine -like '*run_clipper_lan.py*') };" ^
  "foreach ($r in $runners) { Stop-Process -Id $r.ProcessId -Force -ErrorAction SilentlyContinue };" ^
  "foreach ($port in @(3005, 5000)) {" ^
  "  $conns = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue;" ^
  "  foreach ($c in $conns) { Stop-Process -Id $c.OwningProcess -Force -ErrorAction SilentlyContinue }" ^
  "};" ^
  "$lnk = Join-Path ([Environment]::GetFolderPath('Startup')) 'YouTube-Studio-Silent-Server.lnk';" ^
  "if (Test-Path $lnk) { Remove-Item $lnk -Force -ErrorAction SilentlyContinue; Write-Host 'Removed Silent Auto-Start from Windows Startup.' -ForegroundColor Yellow };" ^
  "Write-Host 'Silent Server stopped cleanly!' -ForegroundColor Green;"

echo.
pause
