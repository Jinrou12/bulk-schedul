$ErrorActionPreference = "SilentlyContinue"

$ProjectDir = Split-Path -Parent $PSScriptRoot
Set-Location $ProjectDir

# Ensure Node.js, Git, and Python user paths are visible in background sessions
$extraPaths = @(
  "$env:LOCALAPPDATA\Programs\nodejs",
  "$env:LOCALAPPDATA\Programs\Git\cmd",
  "C:\Program Files\nodejs"
)
$pyRoot = Join-Path $env:LOCALAPPDATA "Programs\Python"
if (Test-Path $pyRoot) {
  Get-ChildItem -Path $pyRoot -Directory | ForEach-Object {
    $extraPaths += $_.FullName
    $extraPaths += (Join-Path $_.FullName "Scripts")
  }
}
foreach ($p in $extraPaths) {
  if ((Test-Path $p) -and ($env:Path -notlike "*$p*")) {
    $env:Path = "$p;$env:Path"
  }
}

$LogDir = Join-Path $ProjectDir ".server-logs"
if (-not (Test-Path $LogDir)) {
  New-Item -ItemType Directory -Path $LogDir -Force | Out-Null
}
$PidFile = Join-Path $LogDir "daemon.pid"
$PID | Out-File -FilePath $PidFile -Encoding ascii -Force

$ClipperDir = Join-Path (Split-Path -Parent $ProjectDir) "Vdo to clip multi"
$ClipperLauncher = Join-Path $ProjectDir "scripts\run_clipper_lan.py"

function Test-TcpPortListening([int]$Port) {
  $conn = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
  return ($null -ne $conn)
}

function Resolve-PythonExe {
  foreach ($candidate in @("python", "py")) {
    try {
      $ver = & $candidate --version 2>&1
      if ("$ver" -match "Python\s+\d+\.\d+") { return $candidate }
    } catch {}
  }
  if (Test-Path $pyRoot) {
    $exe = Get-ChildItem -Path $pyRoot -Filter "python.exe" -Recurse -Depth 2 -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($exe) { return $exe.FullName }
  }
  return $null
}

# Watchdog loop: silently keeps both Port 3005 (Studio) and Port 5000 (Clipper Pro) alive on 0.0.0.0
while ($true) {
  # 1. Keep YouTube Studio Pro (Port 3005) online on 0.0.0.0:3005
  if (-not (Test-TcpPortListening 3005)) {
    $studioLog = Join-Path $LogDir "studio-3005.log"
    $studioErr = Join-Path $LogDir "studio-3005.err.log"
    if ((Test-Path $studioLog) -and ((Get-Item $studioLog).Length -gt 5MB)) {
      Clear-Content $studioLog -ErrorAction SilentlyContinue
    }
    $env:NEXTAUTH_URL = "http://localhost:3005"
    $buildId = Join-Path $ProjectDir ".next\BUILD_ID"
    if (Test-Path $buildId) {
      Start-Process -FilePath "cmd.exe" -ArgumentList "/c npm run start -- -H 0.0.0.0 -p 3005" -WorkingDirectory $ProjectDir -WindowStyle Hidden -RedirectStandardOutput $studioLog -RedirectStandardError $studioErr
    } else {
      Start-Process -FilePath "cmd.exe" -ArgumentList "/c npm run dev -- -H 0.0.0.0 -p 3005" -WorkingDirectory $ProjectDir -WindowStyle Hidden -RedirectStandardOutput $studioLog -RedirectStandardError $studioErr
    }
  }

  # 2. Keep Khmer Video Clipper Pro (Port 5000) online on 0.0.0.0:5000 if Vdo to clip multi exists on this PC Server
  if ((Test-Path (Join-Path $ClipperDir "api.py")) -and (-not (Test-TcpPortListening 5000))) {
    $pyExe = Resolve-PythonExe
    if ($pyExe) {
      $clipLog = Join-Path $LogDir "clipper-5000.log"
      $clipErr = Join-Path $LogDir "clipper-5000.err.log"
      if ((Test-Path $clipLog) -and ((Get-Item $clipLog).Length -gt 5MB)) {
        Clear-Content $clipLog -ErrorAction SilentlyContinue
      }
      Start-Process -FilePath $pyExe -ArgumentList "`"$ClipperLauncher`" --dir `"$ClipperDir`" --port 5000" -WorkingDirectory $ClipperDir -WindowStyle Hidden -RedirectStandardOutput $clipLog -RedirectStandardError $clipErr
    }
  }

  Start-Sleep -Seconds 6
}
