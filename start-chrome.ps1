# Start Google Chrome with remote debugging for x-cashtag-pulse.
# Log into x.com, then: node search-cashtag.js --symbol WEAT --query "..."

$ErrorActionPreference = "Stop"

$chromePaths = @(
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
  "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
)

$chrome = $chromePaths | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $chrome) {
  Write-Error "Google Chrome not found."
  exit 1
}

$port = 9222

# Prefer shared x-edge-search profile (already logged in) if present
$shared = Join-Path (Split-Path $PSScriptRoot -Parent) "x-edge-search\chrome-manual-profile"
$local = Join-Path $PSScriptRoot "chrome-manual-profile"
$profileDir = if (Test-Path $shared) { $shared } else { $local }
New-Item -ItemType Directory -Force -Path $profileDir | Out-Null

Remove-Item (Join-Path $profileDir "Singleton*") -ErrorAction SilentlyContinue
Remove-Item (Join-Path $profileDir "Lockfile") -ErrorAction SilentlyContinue

$existing = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
if ($existing) {
  Write-Host "Port $port is already in use."
  try {
    $v = Invoke-WebRequest -Uri "http://127.0.0.1:$port/json/version" -UseBasicParsing -TimeoutSec 2
    Write-Host "CDP already reachable — you can run search-cashtag.js"
    Write-Host $v.Content
  } catch {
    Write-Host "Port busy but CDP not responding. Close processes on port $port and retry."
  }
  exit 0
}

Write-Host ""
Write-Host "Starting Chrome (manual login profile)"
Write-Host "  Profile: $profileDir"
Write-Host "  Debug:   http://127.0.0.1:$port"
Write-Host ""
Write-Host "1) Log into x.com in the Chrome window"
Write-Host "2) Leave Chrome open"
Write-Host "3) node search-cashtag.js --symbol WEAT --query `"`$weat since:2026-01-01 until:2026-07-21 min_faves:50`""
Write-Host ""

Start-Process -FilePath $chrome -ArgumentList @(
  "--remote-debugging-port=$port",
  "--remote-allow-origins=*",
  "--user-data-dir=$profileDir",
  "--no-first-run",
  "--no-default-browser-check",
  "https://x.com/home"
)

Start-Sleep -Seconds 2
try {
  Invoke-WebRequest -Uri "http://127.0.0.1:$port/json/version" -UseBasicParsing -TimeoutSec 5 | Out-Null
  Write-Host "CDP OK — Chrome is ready for login / search."
} catch {
  Write-Host "Chrome started but CDP not ready yet. Wait a few seconds."
}
