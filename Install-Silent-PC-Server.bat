@echo off
chcp 65001 >nul
title Install Silent PC Server (Port 3005 + Clipper 5000)
cd /d "%~dp0"

echo ====================================================================
echo   YouTube Studio + Clipper Pro — Silent PC Server Setup
echo   (Runs 100%% silently in background + Auto-starts on Windows boot)
echo ====================================================================
echo.

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$root = '%~dp0'.TrimEnd('\');" ^
  "$vbs = Join-Path $root 'scripts\silent-server-daemon.vbs';" ^
  "$startupDir = [Environment]::GetFolderPath('Startup');" ^
  "$lnkPath = Join-Path $startupDir 'YouTube-Studio-Silent-Server.lnk';" ^
  "$wsh = New-Object -ComObject WScript.Shell;" ^
  "$sc = $wsh.CreateShortcut($lnkPath);" ^
  "$sc.TargetPath = 'wscript.exe';" ^
  "$sc.Arguments = '\"' + $vbs + '\"';" ^
  "$sc.WorkingDirectory = $root;" ^
  "$sc.WindowStyle = 7;" ^
  "$sc.Description = 'Silent Central Studio Server (Port 3005 + Clipper Pro Port 5000)';" ^
  "$sc.Save();" ^
  "Write-Host '[1/4] Registered Silent Auto-Start in Windows Startup!' -ForegroundColor Green;" ^
  "$existing = Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -like '*silent-server-runner.ps1*' };" ^
  "foreach ($p in $existing) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue };" ^
  "Write-Host '[2/4] Opening Firewall Ports 3005 & 5000 for other PCs (if needed)...' -ForegroundColor Cyan;" ^
  "try { Start-Process -FilePath 'netsh' -ArgumentList 'advfirewall firewall add rule name=\"YouTube Studio Central Server (3005,5000)\" dir=in action=allow protocol=TCP localport=3005,5000' -Verb RunAs -WindowStyle Hidden -Wait -ErrorAction Stop; Write-Host '      Firewall rules configured!' -ForegroundColor Green } catch { Write-Host '      (Skipped Admin Firewall prompt — Tailscale works automatically without Firewall changes)' -ForegroundColor Yellow };" ^
  "Write-Host '[3/4] Starting Silent Background Server right now...' -ForegroundColor Cyan;" ^
  "Start-Process -FilePath 'wscript.exe' -ArgumentList ('\"' + $vbs + '\"') -WindowStyle Hidden;" ^
  "Start-Sleep -Seconds 4;" ^
  "Write-Host '[4/4] Detecting PC Server Network Links...' -ForegroundColor Green;" ^
  "Write-Host '';" ^
  "Write-Host '====================================================================' -ForegroundColor Green;" ^
  "Write-Host '  SILENT PC SERVER IS ACTIVE! Open any link below on OTHER PCs:' -ForegroundColor White;" ^
  "Write-Host '====================================================================' -ForegroundColor Green;" ^
  "$ips = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } | Select-Object -ExpandProperty IPAddress;" ^
  "foreach ($ip in $ips) {" ^
  "  $label = if ($ip -like '100.*') { 'Tailscale (Anywhere / Outside Wi-Fi)' } else { 'Home / Office Wi-Fi (LAN)' };" ^
  "  Write-Host ('  -> http://' + $ip + ':3005   [' + $label + ']') -ForegroundColor Yellow;" ^
  "}" ^
  "Write-Host '  -> http://localhost:3005        [On this PC Server]' -ForegroundColor Gray;" ^
  "Write-Host '====================================================================' -ForegroundColor Green;"

echo.
pause
