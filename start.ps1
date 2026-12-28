param([Parameter(Position = 0)][ValidateSet('start', 'stop', 'logs', 'status', 'package', 'help')][string]$Command = 'start')
$ErrorActionPreference = 'Stop'
$RootDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $RootDir

if ($Command -eq 'help') {
  Write-Output 'Usage: .\start.bat [start|stop|logs|status|package]'
  Write-Output 'Default: start the production app in the background using Docker or Podman Compose.'
  exit 0
}
if ($Command -eq 'package') {
  if (-not (Get-Command npm -ErrorAction SilentlyContinue)) { throw 'npm is required to build the release package.' }
  & npm run package
  exit $LASTEXITCODE
}
$Engine = $null
if (Get-Command docker -ErrorAction SilentlyContinue) {
  & docker info *> $null
  if ($LASTEXITCODE -eq 0) {
    & docker compose version *> $null
    if ($LASTEXITCODE -eq 0) { $Engine = 'docker' }
  }
}
if (-not $Engine -and (Get-Command podman -ErrorAction SilentlyContinue)) {
  & podman info *> $null
  if ($LASTEXITCODE -eq 0) {
    & podman compose version *> $null
    if ($LASTEXITCODE -eq 0) { $Engine = 'podman' }
  }
}
if (-not $Engine) { throw 'A running Docker Compose v2 or Podman Compose installation is required.' }

switch ($Command) {
  'start' {
    & $Engine compose up -d --build
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    $Port = if ($env:PORT) { $env:PORT } else { '3000' }
    Write-Output "FreeFinAnalytics is running at http://localhost:$Port ($Engine Compose)"
    Write-Output 'Use .\start.bat status, logs, or stop to manage it.'
  }
  'stop' { & $Engine compose down; exit $LASTEXITCODE }
  'logs' { & $Engine compose logs -f --tail=100; exit $LASTEXITCODE }
  'status' { & $Engine compose ps; exit $LASTEXITCODE }
}
