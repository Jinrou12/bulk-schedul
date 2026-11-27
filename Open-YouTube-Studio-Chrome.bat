@echo off
chcp 65001 >nul
title YouTube Studio Chrome Launcher (Multi-Profile)
setlocal

echo ====================================================================
echo   YouTube Studio Chrome Launcher (1 Gmail = 1 Isolated Profile)
echo ====================================================================
echo.

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$root = '%~dp0'.TrimEnd('\');" ^
  "$regPath = Join-Path $root '.chrome-profiles.json';" ^
  "$profiles = @();" ^
  "if (Test-Path $regPath) { try { $raw = Get-Content -Raw -Encoding UTF8 $regPath | ConvertFrom-Json; if ($raw -is [array]) { $profiles = $raw } elseif ($raw) { $profiles = @($raw) } } catch {} }" ^
  "if ($profiles.Count -eq 0) { $profiles = @([PSCustomObject]@{ id='profile_1'; label='Chrome Profile #1'; port=9225; profileDir=(Join-Path $root 'chrome_studio_profile'); proxyServer=$null; channelName=$null; channelId=$null }) }" ^
  "$exe = @('C:\Program Files\Google\Chrome\Application\chrome.exe','C:\Program Files (x86)\Google\Chrome\Application\chrome.exe',(Join-Path $env:LOCALAPPDATA 'Google\Chrome\Application\chrome.exe'),'C:\Program Files\Microsoft\Edge\Application\msedge.exe') | Where-Object { Test-Path $_ } | Select-Object -First 1;" ^
  "if (-not $exe) { Write-Host 'ERROR: Google Chrome / Edge not found!' -ForegroundColor Red; pause; exit 1 }" ^
  "$argPick = '%~1';" ^
  "$chosen = $null;" ^
  "if ($argPick) { $chosen = $profiles | Where-Object { $_.id -eq $argPick -or [string]$_.port -eq $argPick } | Select-Object -First 1 }" ^
  "if (-not $chosen -and $profiles.Count -eq 1) { $chosen = $profiles[0] }" ^
  "if (-not $chosen) {" ^
  "  for ($i = 0; $i -lt $profiles.Count; $i++) {" ^
  "    $p = $profiles[$i];" ^
  "    $ch = if ($p.channelName) { $p.channelName } else { '(Not logged in yet)' };" ^
  "    $px = if ($p.proxyServer) { ' [Proxy: ' + $p.proxyServer + ']' } else { '' };" ^
  "    Write-Host ('  [' + ($i + 1) + '] ' + $p.label + ' (Port ' + $p.port + ') -> ' + $ch + $px);" ^
  "  }" ^
  "  Write-Host '';" ^
  "  $sel = Read-Host ('Select Profile number (1-' + $profiles.Count + ', default 1)');" ^
  "  $idx = 0; if ($sel -match '^\d+$') { $idx = [int]$sel - 1 }" ^
  "  if ($idx -lt 0 -or $idx -ge $profiles.Count) { $idx = 0 }" ^
  "  $chosen = $profiles[$idx];" ^
  "}" ^
  "$dir = $chosen.profileDir; if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }" ^
  "Write-Host ('Launching: ' + $chosen.label + ' on Port ' + $chosen.port + '...') -ForegroundColor Green;" ^
  "$launchedViaApi = $false;" ^
  "try {" ^
  "  $apiBody = @{ action = 'open'; profileId = $chosen.id } | ConvertTo-Json -Compress;" ^
  "  $resp = Invoke-RestMethod -Uri 'http://localhost:3005/api/youtube/studio-browser' -Method Post -ContentType 'application/json' -Body $apiBody -TimeoutSec 12;" ^
  "  if ($resp -and $resp.browserRunning) { $launchedViaApi = $true; Write-Host 'Opened via Studio Server (with Dedicated Proxy Relay support)!' -ForegroundColor Cyan }" ^
  "} catch {}" ^
  "if (-not $launchedViaApi) {" ^
  "  $url = if ($chosen.channelId) { 'https://studio.youtube.com/channel/' + $chosen.channelId } else { 'https://studio.youtube.com' };" ^
  "  $argList = '--remote-debugging-port=' + $chosen.port + ' --user-data-dir=\"' + $dir + '\"';" ^
  "  if ($chosen.proxyServer -and ($chosen.proxyServer -notmatch '@')) { $argList += ' --proxy-server=' + $chosen.proxyServer }" ^
  "  $argList += ' --no-first-run --no-default-browser-check --new-window --start-maximized ' + $url;" ^
  "  Start-Process -FilePath $exe -ArgumentList $argList -WindowStyle Maximized;" ^
  "}"
