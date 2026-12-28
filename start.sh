#!/usr/bin/env bash
set -euo pipefail
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

usage() {
  printf 'Usage: ./start.sh [start|stop|logs|status|package|rebuild]\n'
  printf 'Default: start the production app in the background using Docker or Podman Compose.\n'
}

command_name="${1:-start}"
case "$command_name" in
  start|stop|logs|status|package|rebuild) ;;
  -h|--help|help) usage; exit 0 ;;
  *) usage >&2; exit 2 ;;
esac

if [[ "$command_name" == package ]] || [[ "$command_name" == rebuild ]]; then
  command -v npm >/dev/null 2>&1 || { printf 'npm is required to build the release package.\n' >&2; exit 1; }
  npm run package
  exit $?
fi

ENGINE=""
if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
  ENGINE=docker
elif command -v podman >/dev/null 2>&1 && podman info >/dev/null 2>&1 && podman compose version >/dev/null 2>&1; then
  ENGINE=podman
else
  printf 'Docker Compose v2 or Podman Compose is required. Install and start Docker/Podman, then retry.\n' >&2
  exit 1
fi

case "$command_name" in
  start)
    "$ENGINE" compose up -d --build
    printf 'FreeFinAnalytics is running at http://localhost:%s (%s Compose)\n' "${PORT:-3000}" "$ENGINE"
    printf 'Use ./start.sh status, logs, or stop to manage it.\n'
    ;;
  stop) "$ENGINE" compose down ;;
  logs) "$ENGINE" compose logs -f --tail=100 ;;
  status) "$ENGINE" compose ps ;;
  rebuild) "$ENGINE" compose up -d --build ;;
esac
