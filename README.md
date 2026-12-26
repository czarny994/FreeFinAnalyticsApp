# FreeFinAnalytics

FreeFinAnalytics is a local-first wealth-tracking and portfolio analytics web application built with Node.js, Express, and EJS. It combines two-step XTB `.xlsx` report imports with manual tracking of savings, bonds, term deposits, financial calculators, dividends, and asset allocation — keeping all financial data on your own machine or inside your own Docker volume.

## Quick Start (Local Node.js or Docker Container)

Interactive launcher scripts let you run FreeFinAnalytics locally with Node.js in development or production mode, or inside a Docker container:

- **Linux / macOS**: `./start.sh` (or directly `./start.sh local`, `./start.sh docker`, `./start.sh stop`)
- **Windows**: `start.bat` or `.\start.ps1` (or `.\start.bat local`, `.\start.bat docker`, `.\start.bat stop`)

Once started, open `http://localhost:3000`.

Run the local production build with `./start.sh production` on Linux/macOS, or `start.bat production` on Windows. This uses Node.js directly with `NODE_ENV=production` and `ANALIZATOR_ENV=production`, binds to `127.0.0.1` by default, installs production dependencies when needed, and stores data in the local `data/` directory. Press Ctrl+C to stop the server.

### Manual Local Run

```sh
cp .env.example .env
npm install
npm start
```

### Manual Docker Run

Using Docker Compose (recommended — automatically configures the persistent volume and healthcheck):

```sh
docker compose up -d --build
```

Or directly with `Dockerfile`:

```sh
docker build -t freefinanalytics .
docker run -d -p 3000:3000 -v freefinanalytics_data:/app/data --name freefinanalytics freefinanalytics
```

### Building the Distribution Package (`.zip` / `.tar.gz`)

```sh
npm run package
```

Creates self-contained release archives in `dist/` containing the application source, `Dockerfile`, `docker-compose.yml`, and cross-platform launcher scripts (`start.sh`, `start.bat`, `start.ps1`).

## Project Structure

```text
server.js                   # Express server, routes, and /healthz endpoint
lib/
  store.js                  # Persistent atomic JSON store, demo seed, portfolio queries
  xtb.js                    # XTB XLSX parser (Open Positions, Cash Operations)
  calculations.js           # XIRR, IKE/IKZE limits, bond schedule, real value, SVG charts
  format.js                 # PLN/decimal/date formatting and local SVG icon fallbacks
views/                      # EJS templates (dashboard, wealth modules, imports, dividends)
static/                     # CSS themes, client JS interactions, local SVG icons
scripts/
  create-package.mjs        # Builds .zip and .tar.gz release packages into dist/
Dockerfile                  # Production Node 22 Alpine image (non-root user, healthcheck)
docker-compose.yml          # Compose service with named volume freefinanalytics_data
start.sh                    # Interactive launcher for Linux and macOS
start.bat / start.ps1       # Interactive launcher for Windows
```

## Configuration and Data Persistence

State is persisted atomically to a local JSON file (`*.tmp` write + rename):

- **Local default**: `./data/portfolio-state.json`
- **Docker container default**: `/app/data/portfolio-state.json` (mounted to the `freefinanalytics_data` volume)
- On first startup when no state file exists, a demo dataset is seeded automatically and written to disk.

Supported environment variables (configured in `.env` locally or in `docker-compose.yml`):

- `PORT` — HTTP server port (default: `3000`)
- `HOST` — bind address (local default: `127.0.0.1`; Docker sets `0.0.0.0` inside its network namespace)
- `ANALIZATOR_ENV` — `development` or `production`
- `ANALIZATOR_DB_PATH` — explicit path to the JSON state file
- `ANALIZATOR_DATA_ROOT` — base directory for `portfolio-state.json` when `ANALIZATOR_DB_PATH` is unset

A lightweight health endpoint is available at `GET /healthz`.

## Core Features and Financial Rules

- **XTB `.xlsx` Import**:
  - Two-step workflow: in-memory upload and preview (`/imports/xtb/`) followed by explicit commit.
  - Parses `Open Positions` and `Cash Operations` sheets (25 MB upload limit, SHA-256 duplicate detection).
  - Auto-detects account type from filename prefix (`PLN_`, `IKE_`, `IKZE_`) or lets you pick the account manually.
  - Missing cash balance marks account and total wealth valuations as incomplete rather than assuming zero.
- **Wealth Modules & Valuations**:
  - Custom PLN modules with point-in-time valuations, same-day revision history, and non-destructive archiving.
  - Combined net worth sums active manual modules and complete XTB snapshots over real valuation dates.
- **Editable Bento Dashboard**:
  - 12-column responsive widget grid with drag/resize editing, versioned persistence (`409` on conflict), reset to defaults, and one-click amount masking.
- **Calculators, Dividends & Insights**:
  - **XIRR** return calculation via bisection using actual day counts (`days / 365`).
  - **IKE / IKZE** annual contribution limits for 2024–2027.
  - **Bond calculator** supporting fixed or multi-year rates, compounding or annual payouts, exit fees, and capital gains tax.
  - **Real value** inflation adjustment using user-supplied index values.
  - **Dividends** summary (gross, withholding tax, net) and quarterly breakdown.
  - **Insights & Plan** with asset-class overrides, named goals, target allocation tolerances, and savings cash-flow history.

## Security and Privacy

- Financial state files (`data/`), local `.env` files, and generated packages (`dist/`, `*.zip`, `*.tar.gz`) are excluded via `.gitignore` and `.dockerignore`.
- Local mode binds only to loopback by default. XTB report contents stay on the machine; foreign account values require sending only the currency code and report/transaction dates to the public NBP API to retrieve historical rates.
- The Docker image runs as the unprivileged `node` user.
- All outputs are informational aids only; verify tax filings, statements, and cost basis against official broker documents.

## Verification

```sh
npm test
npm run lint
npm run build
npm run package
```
