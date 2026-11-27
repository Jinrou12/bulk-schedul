@echo off
chcp 65001 >nul
setlocal EnableExtensions

echo ========================================================================
echo   Khmer Video Clipper Pro - 1-Click Fix Stretched Vertical Video (9:16)
echo   Fixes: document.getElementById("studioVideoPlayer") -^> hiddenVideo
echo ========================================================================
echo.

set "TARGET_DIR=%~1"
set "TMP_PS=%TEMP%\fix_clipper_stretch_%RANDOM%.ps1"

powershell -NoProfile -ExecutionPolicy Bypass -Command "$lines = Get-Content -LiteralPath '%~f0' -Encoding UTF8; $idx = [Array]::IndexOf($lines, '###__PS_PAYLOAD__###'); if ($idx -lt 0) { exit 1 }; $body = $lines[($idx+1)..($lines.Length-1)]; [System.IO.File]::WriteAllLines('%TMP_PS%', $body, (New-Object System.Text.UTF8Encoding($false)))"
if errorlevel 1 (
  echo [ERROR] Could not extract PowerShell patcher payload.
  pause
  exit /b 1
)

powershell -NoProfile -ExecutionPolicy Bypass -File "%TMP_PS%" "%TARGET_DIR%"
set "RC=%ERRORLEVEL%"
del /f /q "%TMP_PS%" >nul 2>&1

if not "%RC%"=="0" (
  echo.
  echo [FAILED] Patch did not complete. See message above.
  pause
  exit /b %RC%
)

echo.
pause
exit /b 0

###__PS_PAYLOAD__###
param([string]$TargetDir)
$ErrorActionPreference = 'Stop'

$candidates = @()
if ($TargetDir -and (Test-Path -LiteralPath $TargetDir)) { $candidates += $TargetDir }
$candidates += 'D:\Users\.gemini\antigravity\scratch\Vdo to clip multi'
if ($env:USERPROFILE) {
  $candidates += (Join-Path $env:USERPROFILE '.gemini\antigravity\scratch\Vdo to clip multi')
}
$candidates += (Join-Path (Split-Path -Parent (Get-Location).Path) 'Vdo to clip multi')
$candidates += 'C:\Users\Administrator\.gemini\antigravity\scratch\Vdo to clip multi'

$dir = $null
foreach ($c in $candidates) {
  if ($c -and (Test-Path -LiteralPath (Join-Path $c 'app.js'))) {
    $dir = $c
    break
  }
}

if (-not $dir) {
  Write-Host '[ERROR] Could not find "Vdo to clip multi" folder containing app.js.' -ForegroundColor Red
  Write-Host 'Tip: Drag and drop the "Vdo to clip multi" folder onto Fix-Clipper-Stretch.bat' -ForegroundColor Yellow
  exit 1
}

Write-Host ("[FOUND] " + $dir) -ForegroundColor Cyan

$appJs = Join-Path $dir 'app.js'
$tsFile = Join-Path $dir 'src\modules\export_engine.ts'
$indexHtml = Join-Path $dir 'index.html'

$oldExpr = 'document.getElementById("studioVideoPlayer")'
$newJsExpr = '((typeof masterLayer !== "undefined" && masterLayer && masterLayer.videoElement && masterLayer.videoElement.videoWidth ? masterLayer.videoElement : null) || [document.getElementById("hiddenVideo"), document.getElementById("mainVideoPlayer")].find((v) => v && v.videoWidth > 0) || document.getElementById("hiddenVideo") || document.getElementById("mainVideoPlayer"))'
$newTsExpr = '(((masterLayer as any)?.videoElement?.videoWidth ? (masterLayer as any).videoElement : null) || ([document.getElementById("hiddenVideo"), document.getElementById("mainVideoPlayer")] as (HTMLVideoElement | null)[]).find((v) => Boolean(v && v.videoWidth > 0)) || (document.getElementById("hiddenVideo") as HTMLVideoElement | null) || (document.getElementById("mainVideoPlayer") as HTMLVideoElement | null))'

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)

$jsText = [System.IO.File]::ReadAllText($appJs, $utf8NoBom)
if ($jsText.Contains($oldExpr)) {
  if (-not (Test-Path -LiteralPath ($appJs + '.stretch-bak'))) {
    Copy-Item -LiteralPath $appJs -Destination ($appJs + '.stretch-bak') -Force
  }
  $jsText = $jsText.Replace($oldExpr, $newJsExpr)
  [System.IO.File]::WriteAllText($appJs, $jsText, $utf8NoBom)
  Write-Host '[FIXED] app.js patched successfully! (Backup: app.js.stretch-bak)' -ForegroundColor Green
} else {
  Write-Host '[OK] app.js already fixed (no studioVideoPlayer bug).' -ForegroundColor Green
}

if (Test-Path -LiteralPath $tsFile) {
  $tsText = [System.IO.File]::ReadAllText($tsFile, $utf8NoBom)
  if ($tsText.Contains($oldExpr)) {
    if (-not (Test-Path -LiteralPath ($tsFile + '.stretch-bak'))) {
      Copy-Item -LiteralPath $tsFile -Destination ($tsFile + '.stretch-bak') -Force
    }
    $tsText = $tsText.Replace($oldExpr, $newTsExpr)
    [System.IO.File]::WriteAllText($tsFile, $tsText, $utf8NoBom)
    Write-Host '[FIXED] src\modules\export_engine.ts patched successfully!' -ForegroundColor Green
  } else {
    Write-Host '[OK] src\modules\export_engine.ts already fixed.' -ForegroundColor Green
  }
}

if (Test-Path -LiteralPath $indexHtml) {
  $htmlText = [System.IO.File]::ReadAllText($indexHtml, $utf8NoBom)
  $newHtml = [System.Text.RegularExpressions.Regex]::Replace(
    $htmlText,
    'app\.js\?v=([0-9]+(?:\.[0-9]+)?)',
    {
      param($m)
      $ver = [double]$m.Groups[1].Value
      $next = [math]::Floor($ver) + 1
      return ('app.js?v=' + $next + '.0')
    }
  )
  if ($newHtml -ne $htmlText) {
    if (-not (Test-Path -LiteralPath ($indexHtml + '.stretch-bak'))) {
      Copy-Item -LiteralPath $indexHtml -Destination ($indexHtml + '.stretch-bak') -Force
    }
    [System.IO.File]::WriteAllText($indexHtml, $newHtml, $utf8NoBom)
    Write-Host '[FIXED] index.html cache version bumped so browsers reload fixed app.js!' -ForegroundColor Green
  }
}

$verifyJs = [System.IO.File]::ReadAllText($appJs, $utf8NoBom)
if ($verifyJs.Contains($oldExpr)) {
  Write-Host '[ERROR] Verification failed: studioVideoPlayer still present in app.js!' -ForegroundColor Red
  exit 1
}

Write-Host ''
Write-Host '=== VERIFIED 100% FIXED! ===' -ForegroundColor Green
Write-Host 'Now refresh http://localhost:3005 on your main PC and export cleanly!' -ForegroundColor Cyan
