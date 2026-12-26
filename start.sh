#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

PORT="${PORT:-3000}"

compose_cmd() {
  if docker compose version >/dev/null 2>&1; then
    docker compose "$@"
  elif command -v docker-compose >/dev/null 2>&1; then
    docker-compose "$@"
  else
    echo "Błąd: Nie znaleziono 'docker compose' ani 'docker-compose'." >&2
    exit 1
  fi
}

run_local() {
  if ! command -v node >/dev/null 2>&1; then
    echo "Błąd: Node.js nie jest zainstalowany (wymagany Node.js >= 20)." >&2
    exit 1
  fi
  local node_major
  node_major="$(node -p "process.versions.node.split('.')[0]")"
  if [ "$node_major" -lt 20 ]; then
    echo "Błąd: Wykryto Node.js v$(node -v). Wymagany jest Node.js >= 20." >&2
    exit 1
  fi

  if [ ! -f ".env" ] && [ -f ".env.example" ]; then
    cp ".env.example" ".env"
    echo "Utworzono plik .env na podstawie .env.example."
  fi

  mkdir -p "$ROOT_DIR/data"

  if [ ! -d "$ROOT_DIR/node_modules" ]; then
    echo "Instalowanie zależności npm..."
    if [ "${NODE_ENV:-development}" = "production" ]; then npm install --omit=dev; else npm install; fi
  fi

  echo ""
  echo "Uruchamianie FreeFinAnalytics lokalnie na http://localhost:${PORT}"
  echo "Dane zapisywane są w katalogu: $ROOT_DIR/data"
  echo "Naciśnij Ctrl+C, aby zatrzymać serwer."
  echo ""
  exec npm start
}

run_local_production() {
  export NODE_ENV=production
  export ANALIZATOR_ENV=production
  export HOST="${HOST:-127.0.0.1}"
  run_local
}

run_docker() {
  if ! command -v docker >/dev/null 2>&1; then
    echo "Błąd: Docker nie jest zainstalowany." >&2
    exit 1
  fi
  if ! docker info >/dev/null 2>&1; then
    echo "Błąd: Demon Dockera nie jest uruchomiony. Uruchom Docker Desktop lub usługę docker." >&2
    exit 1
  fi

  echo ""
  echo "Budowanie i uruchamianie kontenera FreeFinAnalytics..."
  compose_cmd up -d --build

  if command -v curl >/dev/null 2>&1; then
    echo -n "Oczekiwanie na gotowość aplikacji"
    for _ in $(seq 1 30); do
      if curl -fsS "http://127.0.0.1:${PORT}/healthz" >/dev/null 2>&1; then
        echo " OK!"
        break
      fi
      echo -n "."
      sleep 1
    done
    echo ""
  fi

  echo "Aplikacja działa w kontenerze pod adresem: http://localhost:${PORT}"
  echo "Dane trwale zapisywane są w wolumenie Dockera 'freefinanalytics_data'."
  echo "Zatrzymanie: ./start.sh stop   |   Logi: ./start.sh logs"
}

stop_docker() {
  compose_cmd down
  echo "Kontener FreeFinAnalytics został zatrzymany."
}

logs_docker() {
  compose_cmd logs -f --tail=100
}

build_package() {
  if [ ! -d "$ROOT_DIR/node_modules" ]; then
    npm install
  fi
  npm run package
}

case "${1:-}" in
  local) run_local ;;
  production) run_local_production ;;
  docker) run_docker ;;
  stop) stop_docker ;;
  logs) logs_docker ;;
  package) build_package ;;
  "")
    echo "=============================================="
    echo "  FreeFinAnalytics — wybór trybu uruchomienia"
    echo "=============================================="
    echo "  1) Uruchom lokalnie (development)"
    echo "  2) Uruchom lokalnie (production, bez Dockera)"
    echo "  3) Uruchom w kontenerze (Docker)"
    echo "  4) Zatrzymaj kontener Docker"
    echo "  5) Pokaż logi kontenera Docker"
    echo "  6) Zbuduj paczkę dystrybucyjną (.zip / .tar.gz)"
    echo "  0) Wyjście"
    echo ""
    read -r -p "Wybierz opcję [1-5, 0]: " choice
    case "$choice" in
      1) run_local ;;
      2) run_local_production ;;
      3) run_docker ;;
      4) stop_docker ;;
      5) logs_docker ;;
      6) build_package ;;
      0) exit 0 ;;
      *) echo "Nieznana opcja: $choice" >&2; exit 1 ;;
    esac
    ;;
  *)
    echo "Użycie: ./start.sh [local|production|docker|stop|logs|package]" >&2
    exit 1
    ;;
esac
