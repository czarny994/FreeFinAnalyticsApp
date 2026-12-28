# FreeFinAnalytics

FreeFinAnalytics is a local-first portfolio and wealth tracker. It imports XTB XLSX reports and tracks manual assets, bonds, dividends, goals, and portfolio performance. Your data stays on your computer in a persistent Docker volume.

## Start the app

Requirements: a running Docker Compose v2 installation or Podman with `podman compose` on Windows, macOS, or Linux. Podman Compose must be available as the provider used by `podman compose`.

- Windows: double-click `start.bat`.
- macOS/Linux: run `./start.sh` (run `chmod +x start.sh` first if needed).

The first start builds the production image and starts the app in the background. The launcher prefers a working Docker Compose installation, then falls back to Podman Compose. Open <http://localhost:3000>. There is one default start mode; no development/production choice.

Manage the app from the project folder:

| Command | Windows | macOS / Linux |
| --- | --- | --- |
| Start or update | `start.bat` | `./start.sh` |
| Status | `start.bat status` | `./start.sh status` |
| Follow logs | `start.bat logs` | `./start.sh logs` |
| Stop | `start.bat stop` | `./start.sh stop` |
| Build release archives | `start.bat package` | `./start.sh package` |

`stop` stops and removes the container, but keeps the `freefinanalytics_data` volume. Start again with the default command. Do not run `docker compose down -v` unless you intend to delete the stored data.

## Keep it running after a computer restart

Compose uses `restart: unless-stopped`, so Docker or Podman restarts the app when its service starts again. For automatic recovery after a reboot, enable your container engine to start with the computer:

- Windows/macOS: enable Docker Desktop or Podman Desktop to start when you sign in. The app becomes available after the engine starts.
- Linux with systemd: enable the Docker service, for example `sudo systemctl enable --now docker`.

This is a restart policy, not a separate operating-system login service. If you explicitly run `start.bat stop` or `./start.sh stop`, the container is removed and will not start after reboot until you start it again. Rootless Podman services may need a user systemd unit with lingering enabled to start before login.

## Data, backup, and restore

Data is stored in the named volume `freefinanalytics_data`, which survives container rebuilds and normal stops. Docker and Podman keep separate volumes, so switching engines does not automatically move existing data. Use the app's **Data backup / Kopia danych** page to download a JSON backup on the old computer/engine and restore it on the new one. Restore replaces the current app data after confirmation; keep the downloaded backup private because it contains financial information. An XTB `.xlsx` report is not a full app backup.

## Using wealth modules

Modules are custom asset entries for things that are not automatically imported from XTB reports, such as savings accounts, term deposits, property, or other assets. Add a module with a name, an optional description, and its full value in PLN on a chosen date. Open it later to add dated valuations and review its value history. Saving another valuation for the same date revises that date instead of adding a duplicate point. Archive a module when you no longer own or track the asset; archiving preserves its past history. Keep XTB accounts and reports in the separate XTB import workflow.

## Features

- Two-step XTB XLSX import with preview and duplicate detection.
- Manual asset modules and valuations, treasury-bond tracking, dividends, and savings history.
- Portfolio dashboards, allocation, goals, return and benchmark analytics.
- Polish and English interface.

## Development and verification

The supported end-user launcher starts the production Docker Compose service. For development, run `npm install` and `npm start`; this is a developer workflow, not a second launcher mode. Node.js 20+ is required for development and the release-package command.

```sh
npm test
npm run lint
npm run build
npm run package
```

## FreeFinAnalytics

FreeFinAnalytics to lokalna aplikacja do analizy portfela i śledzenia majątku. Importuje raporty XTB XLSX i pozwala śledzić inne aktywa, obligacje, dywidendy, cele oraz wyniki portfela. Dane pozostają na Twoim komputerze w trwałym wolumenie Dockera.

## Uruchomienie aplikacji

Wymagania: działający Docker Compose v2 albo Podman z poleceniem `podman compose` w Windows, macOS lub Linuxie. Podman Compose musi być dostępny jako provider dla `podman compose`.

- Windows: kliknij dwukrotnie `start.bat`.
- macOS/Linux: uruchom `./start.sh` (w razie potrzeby wcześniej `chmod +x start.sh`).

Przy pierwszym uruchomieniu aplikacja zbuduje produkcyjny obraz i uruchomi się w tle. Launcher najpierw używa działającego Docker Compose, a w razie jego braku przełącza się na Podman Compose. Otwórz <http://localhost:3000>. Jest jeden domyślny tryb uruchomienia — bez wyboru development/production.

Polecenia uruchamiaj w katalogu projektu:

| Polecenie | Windows | macOS / Linux |
| --- | --- | --- |
| Uruchom lub zaktualizuj | `start.bat` | `./start.sh` |
| Status | `start.bat status` | `./start.sh status` |
| Pokaż logi | `start.bat logs` | `./start.sh logs` |
| Zatrzymaj | `start.bat stop` | `./start.sh stop` |
| Zbuduj paczki dystrybucyjne | `start.bat package` | `./start.sh package` |

`stop` zatrzymuje i usuwa kontener, ale zachowuje wolumen `freefinanalytics_data`. Aby ponownie uruchomić aplikację, użyj domyślnego polecenia. Nie uruchamiaj `docker compose down -v`, jeśli nie chcesz usunąć zapisanych danych.

## Ciągła praca po restarcie komputera

Compose ma ustawienie `restart: unless-stopped`, więc Docker lub Podman ponownie uruchamia aplikację po swoim starcie. Aby aplikacja wróciła po restarcie komputera, włącz automatyczny start używanego silnika kontenerów:

- Windows/macOS: włącz automatyczny start Docker Desktop lub Podman Desktop po zalogowaniu. Aplikacja będzie dostępna po uruchomieniu silnika.
- Linux z systemd: włącz usługę Docker, na przykład `sudo systemctl enable --now docker`.

To polityka restartu kontenera, a nie osobna usługa systemowa logowania. Jeśli jawnie wykonasz `start.bat stop` lub `./start.sh stop`, kontener zostanie usunięty i nie uruchomi się po restarcie, dopóki ponownie go nie wystartujesz. Rootless Podman może wymagać usługi użytkownika systemd z włączonym lingeringiem.

## Dane, kopia i przywracanie

Dane są przechowywane w nazwanym wolumenie `freefinanalytics_data`, który przetrwa przebudowę kontenera i zwykłe zatrzymanie. Docker i Podman mają osobne wolumeny — zmiana silnika nie przenosi automatycznie danych. Użyj strony **Data backup / Kopia danych**, aby pobrać kopię JSON ze starego komputera/silnika i przywrócić ją w nowym. Przywrócenie po potwierdzeniu zastępuje obecne dane; chroń plik kopii, bo zawiera informacje finansowe. Raport XTB `.xlsx` nie jest pełną kopią aplikacji.

## Korzystanie z modułów majątku

Moduły to własne wpisy aktywów, których aplikacja nie importuje automatycznie z raportów XTB — na przykład konta oszczędnościowe, lokaty, nieruchomości lub inne składniki majątku. Dodaj moduł, podając nazwę, opcjonalny opis oraz pełną wartość w PLN na wybrany dzień. Później otwórz moduł, aby dodawać wyceny z datą i przeglądać historię wartości. Ponowny zapis wyceny z tą samą datą koryguje ten dzień zamiast tworzyć duplikat. Zarchiwizuj moduł, gdy nie posiadasz już danego składnika lub przestajesz go śledzić — archiwizacja zachowuje wcześniejszą historię. Rachunki i raporty XTB obsługuj osobno w sekcji importu XTB.

## Funkcje

- Dwuetapowy import raportów XTB XLSX z podglądem i wykrywaniem duplikatów.
- Moduły aktywów i wyceny, obligacje skarbowe, dywidendy i historia oszczędności.
- Dashboard, alokacja, cele, analiza stóp zwrotu i benchmarki.
- Interfejs po polsku i angielsku.

## Development i weryfikacja

Launcher dla użytkownika końcowego uruchamia produkcyjną usługę Docker Compose. Do developmentu użyj `npm install` i `npm start` — to ścieżka dla programistów, nie drugi tryb launchera. Node.js 20+ jest wymagany do developmentu i budowania paczki dystrybucyjnej.

```sh
npm test
npm run lint
npm run build
npm run package
```
