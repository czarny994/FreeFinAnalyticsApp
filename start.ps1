param(
  [Parameter(Position = 0)]
  [string]$Mode = ""
)

$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$RootDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $RootDir

$Port = if ($env:PORT) { $env:PORT } else { "3000" }

function Invoke-Compose {
  param([string[]]$ComposeArgs)
  try {
    & docker compose version *> $null
    if ($LASTEXITCODE -eq 0) {
      & docker compose @ComposeArgs
      if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
      return
    }
  } catch {}

  if (Get-Command docker-compose -ErrorAction SilentlyContinue) {
    & docker-compose @ComposeArgs
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    return
  }

  Write-Error "Nie znaleziono 'docker compose' ani 'docker-compose'."
  exit 1
}

function Start-Local {
  if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Error "Node.js nie jest zainstalowany. Zainstaluj Node.js >= 20 ze strony https://nodejs.org/"
    exit 1
  }

  $nodeMajor = [int](& node -p "process.versions.node.split('.')[0]")
  if ($nodeMajor -lt 20) {
    $nodeVer = & node -v
    Write-Error "Wykryto Node.js $nodeVer. Wymagany jest Node.js >= 20."
    exit 1
  }

  if (-not (Test-Path ".env") -and (Test-Path ".env.example")) {
    Copy-Item ".env.example" ".env"
    Write-Host "Utworzono plik .env na podstawie .env.example."
  }

  if (-not (Test-Path "data")) {
    New-Item -ItemType Directory -Path "data" | Out-Null
  }

  if (-not (Test-Path "node_modules")) {
    Write-Host "Instalowanie zależności npm..."
    if ($env:NODE_ENV -eq "production") { & npm install --omit=dev } else { & npm install }
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  }

  Write-Host ""
  Write-Host "Uruchamianie FreeFinAnalytics lokalnie na http://localhost:$Port" -ForegroundColor Cyan
  Write-Host "Dane zapisywane są w katalogu: $RootDir\data"
  Write-Host "Naciśnij Ctrl+C, aby zatrzymać serwer."
  Write-Host ""
  & npm start
}

function Start-LocalProduction {
  $env:NODE_ENV = "production"
  $env:ANALIZATOR_ENV = "production"
  if (-not $env:HOST) { $env:HOST = "127.0.0.1" }
  Start-Local
}

function Start-Docker {
  if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    Write-Error "Docker nie jest zainstalowany. Zainstaluj Docker Desktop."
    exit 1
  }

  & docker info *> $null
  if ($LASTEXITCODE -ne 0) {
    Write-Error "Demon Dockera nie odpowiada. Uruchom Docker Desktop i spróbuj ponownie."
    exit 1
  }

  Write-Host ""
  Write-Host "Budowanie i uruchamianie kontenera FreeFinAnalytics..." -ForegroundColor Cyan
  Invoke-Compose -ComposeArgs @("up", "-d", "--build")

  Write-Host -NoNewline "Oczekiwanie na gotowość aplikacji"
  for ($i = 0; $i -lt 30; $i++) {
    try {
      $resp = Invoke-WebRequest -Uri "http://127.0.0.1:$Port/healthz" -UseBasicParsing -TimeoutSec 2
      if ($resp.StatusCode -eq 200) {
        Write-Host " OK!" -ForegroundColor Green
        break
      }
    } catch {
      Write-Host -NoNewline "."
      Start-Sleep -Seconds 1
    }
  }
  Write-Host ""
  Write-Host "Aplikacja działa w kontenerze pod adresem: http://localhost:$Port" -ForegroundColor Green
  Write-Host "Dane trwale zapisywane są w wolumenie Dockera 'freefinanalytics_data'."
  Write-Host "Zatrzymanie: .\start.bat stop   |   Logi: .\start.bat logs"
}

function Stop-Docker {
  Invoke-Compose -ComposeArgs @("down")
  Write-Host "Kontener FreeFinAnalytics został zatrzymany."
}

function Show-DockerLogs {
  Invoke-Compose -ComposeArgs @("logs", "-f", "--tail=100")
}

function New-DistPackage {
  if (-not (Test-Path "node_modules")) {
    & npm install
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  }
  & npm run package
}

switch ($Mode.ToLower()) {
  "local"   { Start-Local; break }
  "production" { Start-LocalProduction; break }
  "docker"  { Start-Docker; break }
  "stop"    { Stop-Docker; break }
  "logs"    { Show-DockerLogs; break }
  "package" { New-DistPackage; break }
  "" {
    Write-Host "=============================================="
    Write-Host "  FreeFinAnalytics — wybór trybu uruchomienia"
    Write-Host "=============================================="
    Write-Host "  1) Uruchom lokalnie (development)"
    Write-Host "  2) Uruchom lokalnie (production, bez Dockera)"
    Write-Host "  3) Uruchom w kontenerze (Docker)"
    Write-Host "  4) Zatrzymaj kontener Docker"
    Write-Host "  5) Pokaż logi kontenera Docker"
    Write-Host "  6) Zbuduj paczkę dystrybucyjną (.zip / .tar.gz)"
    Write-Host "  0) Wyjście"
    Write-Host ""
    $choice = Read-Host "Wybierz opcję [1-6, 0]"
    switch ($choice) {
      "1" { Start-Local }
      "2" { Start-LocalProduction }
      "3" { Start-Docker }
      "4" { Stop-Docker }
      "5" { Show-DockerLogs }
      "6" { New-DistPackage }
      "0" { exit 0 }
      default { Write-Error "Nieznana opcja: $choice"; exit 1 }
    }
  }
  default {
    Write-Host "Użycie: .\start.ps1 [local|production|docker|stop|logs|package]"
    exit 1
  }
}
