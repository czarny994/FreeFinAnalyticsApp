@echo off
setlocal
set "SCRIPT_DIR=%~dp0"

where pwsh >nul 2>nul
if %ERRORLEVEL%==0 (
  pwsh -NoProfile -ExecutionPolicy Bypass -File "%SCRIPT_DIR%start.ps1" %*
  exit /b %ERRORLEVEL%
)

where powershell >nul 2>nul
if %ERRORLEVEL%==0 (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%SCRIPT_DIR%start.ps1" %*
  exit /b %ERRORLEVEL%
)

echo Blad: Nie znaleziono PowerShell. Uruchom 'npm start' (lokalnie) lub 'docker compose up -d --build' (Docker).
exit /b 1
