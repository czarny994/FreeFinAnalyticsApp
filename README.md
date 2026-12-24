# FreeFinAnalytics — wiedza o projekcie

FreeFinAnalytics to w pełni lokalna aplikacja do śledzenia i analizy majątku. Łączy import raportów XTB z ręcznym prowadzeniem oszczędności, obligacji, lokat i innych modułów majątku. Dane finansowe pozostają na urządzeniu użytkownika.

## Szybki start (Node.js lokalnie lub kontener Docker)

Aplikację można uruchomić na dwa sposoby — **lokalnie w Node.js (>= 20)** albo **w kontenerze Docker** z zachowaniem trwałości danych:

- **Linux / macOS**: uruchom `./start.sh` (lub bezpośrednio `./start.sh local` / `./start.sh docker`)
- **Windows**: uruchom `start.bat` lub `.\start.ps1` (albo `.\start.bat local` / `.\start.bat docker`)

### Ręczne uruchomienie lokalne

```sh
cp .env.example .env
npm install
npm start
```

Dane zapisywane są automatycznie w pliku wskazanym przez `ANALIZATOR_DB_PATH` (domyślnie `./data/portfolio-state.json`).

### Ręczne uruchomienie w kontenerze Docker

```sh
docker compose up -d --build
```

Lub bezpośrednio z `Dockerfile`:

```sh
docker build -t freefinanalytics .
docker run -d -p 3000:3000 -v freefinanalytics_data:/app/data --name freefinanalytics freefinanalytics
```

### Budowanie paczki dystrybucyjnej (`.zip` / `.tar.gz`)

```sh
npm run package
```

Gotowe archiwa z aplikacją, `Dockerfile`, `docker-compose.yml` i skryptami wyboru trybu uruchomienia powstaną w katalogu `dist/`.

---

Ten plik jest jedynym dokumentem wiedzy o projekcie. Zbiera ustalenia techniczne, produktowe i organizacyjne z wcześniejszych dokumentów oraz z pracy modeli kodujących. Nie wolno wpisywać tutaj danych osobowych, numerów rachunków, wartości portfela, ścieżek użytkownika ani innych wrażliwych danych.

## 1. Status i zakres

- Aplikacja jest lokalnym, jednoosobowym modularnym monolitem Django z bazą SQLite.
- Wymagania: Python 3.12+, Django 6.0, openpyxl 3.x, PyYAML 6.x.
- Zrealizowane obszary:
  - inwentaryzacja źródeł (Etap 0),
  - parser i importer XTB w CLI (Etap 1),
  - modele Django ORM, migracje i migratory danych (Etap 2),
  - dashboard portfela, import XLSX z podglądem i zatwierdzeniem (Etap 3),
  - moduły majątku, cele, edytowalny układ dashboardu, analiza, kalkulatory, dywidendy i opcjonalna integracja EquatePlus.
- Narzędzia migracyjne są opcjonalne i uruchamiane ręcznie. Nie wykonują się automatycznie i nie modyfikują danych źródłowych.
- Aplikacja nie łączy się z API XTB. Importuje wyłącznie lokalne pliki XLSX.
- Integracja EquatePlus jest lokalnym, ignorowanym przez Git kodem w `integrations/equateplus` (lub w `ANALIZATOR_INTEGRATIONS_ROOT`). Jest współdzielona przez środowiska i opcjonalna: brak katalogu wyłącza integrację.

### Struktura katalogów

```text
manage.py
config/                 # ustawienia środowisk, URL-e, kontekst, ikony, szablon XTB
src/analizator_majatu/
  cli.py                # polecenia CLI: inventory, import-xtb
  inventory.py          # inwentaryzacja źródeł
  storage.py            # zapis/odczyt SQLite dla CLI
  imports/xtb.py        # parser i walidacja raportów XTB
  sql/                  # zapytania i schemat migracji
  apps/
    accounts/           # BrokerAccount
    imports/            # ImportBatch, ImportDraft, LegacyPayload, migracje, widoki importu
    transactions/       # Transaction, dywidendy, kursy NBP
    portfolio/          # PositionSnapshot, CashBalanceSnapshot, ikony, dashboard
    wealth/             # WealthModule, ModuleValuation, WealthGoal, DashboardLayout,
                        # analiza, kalkulatory, ośrodki danych
templates/              # szablony Django
static/                 # CSS, JavaScript, lokalne ikony zastępcze
scripts/                # run_dev.sh, run_prod.sh, deploy_prod.sh, seed_dev.py
reports/                # tylko .gitkeep w repozytorium; raporty inwentaryzacji ignorowane
```

## 2. Środowiska i uruchamianie

### Instalacja

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -e .
```

### Development

```sh
./scripts/run_dev.sh
```

- Działa pod `http://127.0.0.1:8001/`.
- Używa `ANALIZATOR_ENV=development`.
- Baza: `data/dev/portfolio.sqlite3`, media: `data/dev/media`.
- Skrypt wykonuje migracje przed startem serwera.
- Opcjonalne dane demonstracyjne (fikcyjne):

```sh
ANALIZATOR_ENV=development .venv/bin/python scripts/seed_dev.py
```

Nie uruchamiać generatora demo na produkcji.

### Production

```sh
./scripts/deploy_prod.sh stable
./scripts/run_prod.sh
```

- `deploy_prod.sh` przyjmuje commit, tag lub domyślny `stable`.
- Przed wdrożeniem zatrzymaj działający serwer produkcyjny.
- Skrypt:
  1. sprawdza, czy wybrana wersja obsługuje środowiska (`ANALIZATOR_ENV`),
  2. wykonuje kopię bazy produkcyjnej do `data/backups/`,
  3. przygotowuje detached worktree w `.runtime/production`,
  4. uruchamia migracje na bazie produkcyjnej,
  5. przekazuje ścieżkę do lokalnego pliku z numerami XTB.
- Produkcja działa pod `http://127.0.0.1:8000/`.
- Baza produkcyjna: `data/portfolio.sqlite3`, media: `data/media`.
- Rozwój i produkcja mają osobne bazy i media. Mogą działać równocześnie.

### Konfiguracja

`config/settings.py` obsługuje zmienne środowiskowe:

- `ANALIZATOR_ENV` — `development` albo `production` (domyślnie `production`),
- `ANALIZATOR_DATA_ROOT`, `ANALIZATOR_INTEGRATIONS_ROOT`,
- `ANALIZATOR_DB_PATH`, `ANALIZATOR_MEDIA_ROOT`,
- `ANALIZATOR_XTB_LOCAL_CONFIG` — ścieżka do lokalnej konfiguracji numerów XTB,
- `ANALIZATOR_SECRET_KEY` — w produkcji należy ustawić własny sekret,
- `ANALIZATOR_DEBUG` — domyślnie włączony lokalnie.

`ALLOWED_HOSTS` obejmuje lokalne hosty (`127.0.0.1`, `localhost`, `[::1]`, `testserver`).

### Numery rachunków XTB

- `config/xtb.yaml` jest śledzonym szablonem z pustymi polami `number: ''`.
- Prawdziwe numery należą wyłącznie do lokalnego, ignorowanego `config/xtb.local.yaml` (uprawnienia `600`) lub pliku wskazanego przez `ANALIZATOR_XTB_LOCAL_CONFIG`.
- `scripts/run_dev.sh`, `scripts/run_prod.sh` i `scripts/deploy_prod.sh` przekazują ścieżkę do pliku lokalnego.
- `src/analizator_majatu/imports/xtb.py` scala szablon z plikiem lokalnym.
- Bez lokalnego numeru aplikacja działa z pustymi numerami; walidacja zgodności numeru rachunku w raporcie jest wtedy pomijana.
- Nigdy nie commitować numerów rachunków, baz, raportów XLSX, `.env`, `.venv`, `.runtime` ani integracji lokalnych.

`.gitignore` wyklucza m.in. `data/`, `integrations/equateplus/`, `config/xtb.local.yaml`, `.runtime/`, `.venv/`, `.env`, `*.sqlite3`, `reports/*.json` i pliki Pythona.

## 3. Model danych i importy

### Najważniejsze modele

- `BrokerAccount` — identyfikator, label, broker, waluta bazowa, numer rachunku.
- `ImportBatch` — ślad importu: konto, nazwa pliku, SHA-256, wersja parsera, data raportu, czas importu, kompletność snapshota, ostrzeżenia i nierozpoznane wiersze.
- `Transaction` — operacja z identyfikatorem/kluczem źródłowym; unikalność obejmuje konto i klucz źródłowy.
- `ImportDraft` — tymczasowy podgląd analizy ważny 30 minut; nie jest trwałym przechowywaniem pliku.
- `PositionSnapshot` — pozycja z raportu: konto, batch, ticker, instrument, wolumen, waluta, cena, wartość w PLN, P&L, data raportu.
- `CashBalanceSnapshot` — saldo gotówkowe rachunku z raportu i data.
- `LegacyPayload` — pełny surowy rekord zaimportowany z archiwum lub eksportu przeglądarkowego.
- `WealthModule`, `ModuleValuation` — ręczne moduły majątku i wersjonowane wyceny.
- `WealthGoal` — cel majątkowy.
- `DashboardLayout` — zapisany układ kafelków dashboardu z wersją schematu.
- `InstrumentIcon` — metadane lokalnego cache ikon instrumentów.

Migracje znajdują się w aplikacjach `accounts`, `imports`, `transactions`, `portfolio` i `wealth`.

### Parser XTB (`imports/xtb.py`)

- Czyta arkusze `Cash Operations`, `Closed Positions` i `Open Positions`.
- Rozpoznaje konta po prefiksie nazwy pliku: `PLN_`, `IKE_`, `IKZE_`; przy braku lub niejednoznaczności wymaga wyboru konta.
- Mapuje operacje m.in. na kupno, sprzedaż, dywidendę, podatek od dywidendy, wpłatę i wypłatę.
- Kwoty i ceny przetwarza jako `Decimal`, nie `float`.
- Normalizuje daty, strefę czasową, waluty i tickery.
- Wykrywa niezgodność numeru rachunku w arkuszu z konfiguracją i odrzuca raport, gdy numer jest skonfigurowany i się nie zgadza.
- Zachowuje wiersze nierozpoznane w podglądzie/batchu; zapis jest blokowany, dopóki użytkownik świadomie nie użyje `--allow-unknown`.
- Deduplikuje partie według konta i SHA-256 pliku, a transakcje według stabilnego klucza źródłowego.
- Aktualizuje snapshoty wyłącznie dla konta wskazanego raportem.
- Pusty lub nierozpoznany arkusz `Open Positions` nie może być interpretowany jako zamknięcie wszystkich pozycji.
- Import przez UI jest dwustopniowy: analiza bez zapisu → podgląd → osobne zatwierdzenie.
- Zapis odbywa się atomowo w transakcji bazodanowej; błąd powoduje rollback.
- Limity uploadu: 25 MB, przetwarzanie lokalne.
- Brak pełnego pokrycia danych oznacza stan niekompletny, a nie zero.

### CLI i polecenia zarządzające

```sh
python -m analizator_majatu inventory --source-project ... --xlsx-dir ... --output reports/stage0-inventory.json
python -m analizator_majatu import-xtb "/ścieżka/PLN_raport.xlsx" [--commit] [--account ...] [--allow-unknown]
```

- `inventory` tworzy raport inwentaryzacji z licznikami, sumami kontrolnymi, ścieżkami i skrótami; nie kopiuje pełnych transakcji i nie zmienia źródeł.
- `import-xtb` domyślnie tylko analizuje plik; `--commit` zapisuje wynik do SQLite.
- `python manage.py migrate_stage1_db <ścieżka>` — migracja tabel CLI do ORM; źródłowa baza otwierana tylko do odczytu.
- `python manage.py migrate_legacy_export <json>` — migracja eksportu LocalStorage/IndexedDB.
- `python manage.py migrate_portfolio_history --source-dir <katalog>` — migracja historii archiwum portfela.
- `python manage.py sync_dividend_rates` — synchronizacja kursów NBP potrzebnych do dywidend.

### Migracje danych

- Migratory są idempotentne względem skrótu źródła i zachowują pełne surowe payloady.
- `migrate_legacy_export` nie modyfikuje ani nie usuwa źródłowego JSON; mapuje tylko rekordy o wystarczających polach, a resztę zachowuje jako surowy payload.
- `migrate_portfolio_history` mapuje transakcje i pole `values.portfolioValuePLN`. Batch historii ma `snapshot_complete=false` i nie tworzy bieżących pozycji ani gotówki.
- Pola `totalNetWorthPLN`, Equate, obligacje, Generali, oszczędności i dywidendy z archiwum pozostają w surowym payloadzie, ale nie są automatycznie dodawane do wartości portfela XTB.
- Nie mieszać wartości archiwalnych z raportami XTB w jednej sumie bez uzgodnienia, bo można podwoić ten sam portfel.
- Przed migracją należy mieć kopię bazy; nie usuwać źródeł ani starych danych bez osobnej kopii i porównania.

## 4. Reguły finansowe

### Zasady ogólne

- Wszystkie kwoty, ceny, kursy i podatki liczyć na `Decimal`, nie `float`.
- Brak danych nie może być zamieniany na zero; wynik jest wtedy oznaczony jako niekompletny.
- Każda wartość powinna mieć źródło i datę.
- UI nie wykonuje obliczeń finansowych; robi to warstwa Pythona/serwisów.
- Formatowanie PLN po stronie backendu zapewnia filtr `portfolio_format`.
- Wykresy korzystają z rzeczywistych punktów pomiarowych; nie tworzyć syntetycznych punktów ani nie interpolować brakujących wycen.

### Portfel XTB i snapshoty

- Bieżąca wartość rachunku pochodzi z ostatniego kompletnego raportu: suma wartości pozycji w PLN + saldo gotówkowe z tego samego raportu.
- Nie pobierać gotówki ze starszego raportu do nowszych pozycji.
- Brak salda gotówkowego oznacza niepełną wycenę rachunku.
- Wartość majątku na dzień `D` wybiera ostatni kompletny raport każdego rachunku o dacie nie późniejszej niż `D`.
- Przy tej samej dacie decyduje deterministyczny porządek (`imported_at`, `id`), a konfliktujące raporty są oznaczane.
- Historia XTB korzysta z zapisanych `PortfolioSnapshot` i historii importów; nie dopisuje automatycznie codziennych snapshotów.
- Wynik archiwum portfela jest pokazywany osobno i nie jest domyślnie doliczany do sumy raportów XTB.

### Moduły majątku

- Użytkownik tworzy własne moduły z nazwą, opcjonalnym opisem i ikoną; waluta to PLN.
- Wycena modułu jest stanem na dzień, a nie wpłatą. Kolejna wycena zastępuje poprzednią od swojej daty.
- Data wyceny to dzień kalendarzowy w `Europe/Warsaw`; wyceny z przyszłości są odrzucane.
- Kwoty nie mogą być ujemne. Zobowiązania i majątek netto wymagają osobnego modelu.
- Jedna aktualna wycena na dzień; korekta dopisuje rewizję i nie nadpisuje historii.
- Unikalność nazwy aktywnych modułów bez rozróżniania wielkości liter; identyfikator pozostaje stały po zmianie nazwy.
- Archiwizacja modułu działa od wskazanej daty i zachowuje wcześniejszą historię.
- Stan na dzień `D`: ostatnia wycena modułu o dacie ≤ `D`, jeśli moduł jest aktywny.
- Suma majątku = aktywne moduły ręczne + kompletne wyceny XTB.
- Brak wyceny aktywnego modułu lub kompletnego raportu XTB oznacza sumę niepełną; nie traktować braku jako zera.
- Historia łączna korzysta z osi dat rzeczywistych wycen/raportów; korekta wyceny przelicza późniejsze stany do następnej wyceny. Archiwizacja wpływa na okres od swojej daty.
- Przykładowa logika: jeśli kompletna wycena XTB wynosi `A`, a moduł ręczny ma wycenę `B`, suma wynosi `A + B`; korekta modułu zmienia sumę od dnia korekty, a wcześniejsza historia pozostaje bez zmian.

### Przepływy, wynik i XIRR

- `cashflows.py` uzgadnia przepływy raportów XTB z archiwum według rachunku i dnia.
- W dniu obecnym w obu źródłach pierwszeństwo ma raport.
- Dni występujące wyłącznie w archiwum oraz przepływy w obcych walutach są niepewne i wymagają uzgodnienia.
- Ujemny `DEPOSIT` oznacza wypływ; wpłata inwestora jest przepływem ujemnym, wypłata dodatnia.
- Transfer między rachunkami jest przepływem zewnętrznym dla pojedynczego rachunku, ale przy sumie całego majątku nie wolno podwójnie liczyć transferów wewnętrznych.
- Wynik rachunku = wartość końcowa minus wpłaty netto. Wartość końcowa to pozycje i gotówka z tego samego kompletnego raportu.
- XIRR: rzeczywista liczba dni / 365, przepływy inwestora, wartość końcowa jako dodatni przepływ końcowy, bisekcja; zakres wyszukiwania `log(1+r)` od -100 do 100.
- Przy wielu zmianach znaku wynik może być niejednoznaczny; wykrycie wielu pierwiastków lub brak rozwiązania oznacza brak wyniku.
- Skan numeryczny może pominąć pierwiastki styczne lub bardzo bliskie — przy nietypowych przepływach wymagana jest niezależna kontrola NPV.
- Nie wpisywać wartości końcowej jako dodatkowego przepływu.

### Dywidendy

- Sumowanie brutto i podatku u źródła; netto w PLN według poprzedniego dostępnego kursu NBP.
- Brak kursu oznacza wynik niepełny; nie zastępować brakującego kursu stałą wartością.
- Uzgadnianie archiwum z raportami po dacie i kwocie; nieuzgodnione wpisy są pomijane z ostrzeżeniem, także na wykresie kwartalnym.
- Przepływy/rekordy dywidend z archiwum wymagają potwierdzenia raportem; brak potwierdzenia oznacza stan niepewny.
- Kursy walut są przechowywane lokalnie i synchronizowane poleceniem `sync_dividend_rates`.

### Limity IKE i IKZE

- Limity są wersjonowane rocznie w `calculations.py`; obsługiwane lata: 2024–2027.
- Podstawa: oficjalne obwieszczenia/akty prawne. Dla nieobsługiwanego roku brak limitu.
- Wpłaty na limit wymagają sumy ze wszystkich instytucji.
- Limit dla działalności gospodarczej IKZE jest osobnym wariantem.
- Obserwacja XTB może być częściowa; ręcznie potwierdzona suma ma pierwszeństwo.

### Obligacje

- Drabinka obligacji wymaga serii, terminów wykupu i wartości; ręczne dane użytkownika są źródłem prawdy.
- Symulacja może przyjmować stałą stopę lub stopy dla kolejnych lat, kapitalizację albo roczną wypłatę bez reinvestycji oraz podatek od dodatnich odsetek po opłacie.
- Opłata w scenariuszu jest ograniczona do odsetek.
- Rzeczywiste warunki emisji należy sprawdzać w listach emisyjnych; aplikacja nie pobiera automatycznie stóp ani warunków.
- Ogólna wycena modułu obligacje nie zawiera terminów poszczególnych serii; nie wymyślać ich.

### Wartość realna (GUS CPI)

- Źródło: miesięczne indeksy cen GUS w `apps/wealth/gus_cpi.json`.
- Indeksy miesiąc do miesiąca są łańcuchowane.
- Przeliczenie: `kwota × indeks miesiąca bazowego / indeks miesiąca wyceny`.
- Oba indeksy muszą pochodzić z tej samej serii i mieć wspólną bazę.
- Pomijać brakujące miesiące; nie traktować wskaźnika rok do roku jak miesięcznego.
- Nie szacować brakujących indeksów bez oznaczenia.

### Waluty i dostępność

- Waluty pozycji XTB oznaczają waluty notowania; wartości w raporcie są w PLN.
- Dla kwot operacji gotówkowych rachunku PLN przyjmuje się walutę rachunku; dotyczy to także starszych zapisów i obliczeń dywidend.
- Waluta notowania instrumentu pozostaje osobną informacją.
- Dostępność środków i klasy aktywów są przypisywane ręcznie, jeśli nie wynikają jednoznacznie z danych.
- Brak wyceny nie jest zerową wyceną.

### Kontrola i ograniczenia obliczeń

- Oszczędności korzystają z przepływów ze znakiem i wspólnego uzgadniania źródeł.
- Częściowe pokrycie archiwum raportem jest oznaczane jako niepewne.
- Uzgadnianie po dacie i kwocie nie zastępuje identyfikatora operacji.
- Symulacje obligacji zależą od założeń użytkownika.
- Wyniki nie stanowią porady podatkowej ani potwierdzenia kompletności wyciągów; kwalifikację podatkową, PIT i koszty uzyskania przychodu trzeba weryfikować na dokumentach źródłowych.

## 5. Dashboard, UI i wykresy

- Layout oparty na `templates/base.html` z bocznym menu: Dashboard, Moduły, Import XTB, EquatePlus, Dywidendy, Analiza i plan, Kalkulatory i dane.
- Dashboard w `templates/portfolio/home.html` zawiera m.in. podsumowanie majątku, cel, strukturę majątku, podsumowanie składników, historię, rachunki XTB, ETF/akcje i dywidendy kwartalne.
- Rejestr kafelków i domyślny układ znajdują się w `apps/wealth/dashboard.py`.
- Edycja układu:
  - tryb edycji z przeciąganiem i zmianą rozmiaru,
  - siatka 12 kolumn na komputerze, 6 na tablecie, 1 na telefonie,
  - kolizje są rozwiązywane przez przesuwanie kolejnych kafelków w dół,
  - walidacja identyfikatorów, granic siatki, minimalnych wymiarów i unikalności po stronie serwera,
  - zapis przez POST z CSRF i wersjonowaniem rekordu; konflikt wersji zwraca 409,
  - reset przywraca domyślny układ po potwierdzeniu,
  - obsługa klawiatury i anulowania; ostrzeżenie przed opuszczeniem niezapisanego układu,
  - nieznane identyfikatory są pomijane przy odczycie, a nowe kafelki trzeba dopisać do rejestru i migracji układów.
- Formularze modułów korzystają z `static/css/module-form.css` i okna modalnego; wygląd opiera się na zaokrąglonych polach, czytelnych odstępach i dużych tabelach.
- Wykresy:
  - SVG + JavaScript (`history-chart.js`, `wealth-chart.js`, `allocation.js`),
  - siatka, legenda, jednostki, daty i podpowiedzi po najechaniu/fokusie,
  - okrągłe punkty realnych wartości jako elementy HTML nad SVG, aby nie deformowały się przy skalowaniu,
  - powtarzające się daty są rozróżniane w podpowiedzi czasem i numerem zapisu,
  - reakcja na zmianę rozmiaru przez `ResizeObserver`,
  - brak danych pokazywany jawnie, bez syntetycznych punktów.
- Kolory i oznaczenia: wynik PLN na niebiesko, XIRR na fioletowo, wartości ujemne na czerwono; opis XIRR ma rozwijaną notatkę.
- Ikony instrumentów: brak właściwego logo nie może pozostawiać pustego miejsca — używany jest lokalny fallback z tickerem lub ilustracją kategorii.
- Po zmianach CSS/UI trzeba zaktualizować parametr `?v=` w `templates/base.html`, aby ominąć cache przeglądarki.
- Po zmianach UI należy porównać odpowiedzi HTTP (np. `/`, `/wealth/`, `/wealth/calculators/`, `/imports/xtb/`, `/wealth/insights/`, `/dividends/`, `/equateplus/`) z wcześniejszymi zrzutami, normalizując tokeny CSRF.

## 6. Ikony instrumentów

- Cel: dynamiczne ikony przy pozycjach portfela bez stałej listy tickerów w kodzie i bez blokowania UI przy niedostępności zewnętrznych usług.
- Konfiguracja: `config/icons.yaml`.
- Źródła i kolejność:
  1. LogoAPI.sh — zapytanie po tickerze (`/ticker/{ticker}.svg`), źródło podstawowe bez klucza.
  2. Wikimedia Commons — wyszukiwanie po nazwie instrumentu/emitenta, z kontrolą metadanych, autora i licencji; wymaga atrybucji, jeśli licencja tego wymaga.
  3. Opcjonalne źródła domenowe: FaviconDL, Vemetric, Icon Horse, opcjonalnie Wikidata do rozpoznawania oficjalnej domeny emitenta.
  4. Google S2 Favicon — domyślnie wyłączone, opcjonalna ostatnia próba; endpoint nie ma gwarantowanego kontraktu.
- Nie używać LogoKit jako bezkluczowej rezerwy produkcyjnej (wymaga konta/klucza i atrybucji).
- Zasady bezpieczeństwa:
  - wyłącznie HTTPS, allowlista hostów, krótkie timeouty, limity rozmiaru i przekierowań,
  - walidacja MIME i sygnatury pliku, ochrona przed HTML udającym obraz,
  - SVG traktować ostrożnie: sanitizacja lub rasteryzacja, nie renderować inline,
  - blokować localhost, prywatne IP i niedozwolone przekierowania (SSRF),
  - odrzucać placeholdery, zbyt małe obrazy i odpowiedzi o niskiej pewności,
  - nie wysyłać do dostawców danych portfela; przekazywać tylko ticker, nazwę lub domenę,
  - nie scrapować Google Images ani nie omijać limitów dostawców.
- Cache:
  - pliki lokalne w katalogu mediów, metadane w SQL (`InstrumentIcon`): źródło, URL, domena, metoda rozpoznania, pewność, MIME, wymiary, hash, daty pobrania/odświeżenia, licencja i atrybucja,
  - dodatni TTL ok. 30 dni, negatywny ok. 7 dni, backoff dla 429/5xx z poszanowaniem `Retry-After`,
  - deduplikacja równoległych pobrań; błąd zewnętrzny nie blokuje widoku ani importu,
  - przy usuwaniu rekordu usuwać osierocony plik; komenda `refresh_instrument_icons` do odświeżania.
- Fallback lokalny: `apps/portfolio/icon_fallbacks.py` wybiera ilustrację ETF/instrumentu na podstawie nazwy/tickera; nieznane instrumenty dostają neutralną ilustrację z etykietą „zastępcza”.

## 7. Eksport danych starej aplikacji przeglądarkowej

Eksport LocalStorage i IndexedDB jest osobnym, ręcznym krokiem tylko do odczytu. Plik wynikowy zawiera prywatne dane finansowe — zapisać go poza katalogiem Git i nigdy nie publikować.

1. Otwórz starą aplikację pod `http://localhost:5173/`.
2. Otwórz DevTools → Console.
3. Uruchom skrypt pobierający dane.
4. Zapisz `legacy-browser-export.json` poza repozytorium.

```javascript
(async () => {
  const exportData = {
    format: "legacy-browser-export-v1",
    origin: location.origin,
    exportedAt: new Date().toISOString(),
    localStorage: {},
    indexedDB: {},
    warnings: [],
  };

  for (let i = 0; i < localStorage.length; i += 1) {
    const key = localStorage.key(i);
    exportData.localStorage[key] = localStorage.getItem(key);
  }

  if (typeof indexedDB.databases === "function") {
    const databases = await indexedDB.databases();
    for (const info of databases) {
      if (!info.name) continue;
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open(info.name);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const stores = {};
      for (const storeName of Array.from(db.objectStoreNames)) {
        stores[storeName] = await new Promise((resolve, reject) => {
          const tx = db.transaction(storeName, "readonly");
          const request = tx.objectStore(storeName).getAll();
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
      }
      exportData.indexedDB[info.name] = { version: db.version, stores };
      db.close();
    }
  } else {
    exportData.warnings.push("Ta przeglądarka nie udostępnia indexedDB.databases().");
  }

  const blob = new Blob([JSON.stringify(exportData, null, 2)], {
    type: "application/json",
  });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = "legacy-browser-export.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  console.info("Eksport ukończony. Oryginalne dane pozostały bez zmian.");
})().catch((error) => console.error("Eksport nie powiódł się:", error));
```

Eksport nie modyfikuje ani nie usuwa danych w przeglądarce. Import do nowej bazy wykonuje się osobno przez `migrate_legacy_export`; przed importem warto przejrzeć strukturę eksportu i policzyć rekordy.

## 8. Plan rozwoju i kierunki

### Priorytety z analizy produktu

1. Szybkie usprawnienia:
   - ukrywanie kwot na dashboardzie i w tabelach,
   - wybór daty stanu w dashboardzie z pokazaniem daty źródła każdego składnika,
   - przełącznik wykres/tabela oraz kwartały/miesiące dla dywidend,
   - podsumowanie według konta,
   - wyszukiwanie modułów i instrumentów po nazwie/symbolu.
2. Rozszerzenia oparte na obecnych danych:
   - alokacja według klas aktywów z ręcznymi przypisaniami,
   - koncentracja instrumentów z łączeniem po tickerze/walucie,

   - cele z terminem i typem celu,
   - plan alokacji z edycją udziałów, tolerancją i symulacją podziału przyszłej wpłaty,
   - oszczędności w czasie z rozróżnieniem wpłat zewnętrznych, wypłat i transferów.
3. Funkcje wymagające nowych danych:
   - wersjonowane limity IKE/IKZE z oficjalnych źródeł,
   - drabinka obligacji skarbowych z ręcznymi wpisami,
   - płynność i ekspozycja walutowa,
   - wynik kwotowy i stopa zwrotu (XIRR),
   - wartość realna z indeksami GUS.
4. Dalsze prace:
   - import PPK, szyfrowane kopie i odtwarzanie, scenariusze demo,
   - inne waluty z jawnymi kursami, zdarzenia wpłat/wypłat, import CSV, zobowiązania, przypomnienia.

### Kierunek architektury

- Zachować modularny monolit Django + SQLite; nie przechodzić na mikroserwisy bez wyraźnej potrzeby.
- Logika biznesowa, import, walidacja i obliczenia pozostają w Pythonie; JS tylko do interakcji przeglądarkowych.
- Nowe funkcje dodawać jako osobne modele/migracje/serwisy oraz jawne wpisy w nawigacji i rejestrze kafelków, a nie w centralnym widoku.
- Utrzymywać możliwość migracji do PostgreSQL i wielu użytkowników w przyszłości przez ORM, bez wiązania modeli z jednym użytkownikiem na stałe.
- Stara aplikacja React/Vite/TypeScript jest źródłem odniesienia do czasu potwierdzenia zgodności; nie usuwać archiwalnych danych ani starych plików bez kopii.

### Kamienie milowe migracji

- M0 — inwentaryzacja, kopie i zestaw referencyjny.
- M1 — parser XTB, CLI, deduplikacja, atomowy zapis SQLite.
- M2 — modele ORM, migracje, migrator danych.
- M3 — UI portfela i importu.
- M4 — pozostałe moduły i obliczenia.
- M5 — cutover po porównaniu starych i nowych wyników oraz z planem powrotu.

### Rozwój dashboardu i ikon

- Możliwe przyszłe funkcje dashboardu: ukrywanie opcjonalnych kafelków, wiele zapisanych układów, osobne preferencje urządzeń.
- Rozwój ikon: adaptery Vemetric/FaviconDL/Icon Horse, rozpoznawanie domeny z Wikidata, opcjonalny Google S2, panel diagnostyczny bez ujawniania danych finansowych.
- Nowe kafelki i źródła ikon zawsze wymagają walidacji, testów i świadomej konfiguracji.

## 9. Bezpieczeństwo, prywatność i ograniczenia

- Repozytorium nie może zawierać danych osobowych, numerów rachunków, haseł, tokenów, wartości portfela, ścieżek użytkownika ani plików z danymi finansowymi.
- Lokalne dane trzymać poza Git i z ograniczonymi uprawnieniami (`data/`, backupy, raporty, `config/xtb.local.yaml`).
- `.env` i lokalne integracje są ignorowane; nie publikować ich.
- `ANALIZATOR_SECRET_KEY` w produkcji musi być ustawiony jawnie; domyślna wartość jest tylko lokalna.
- Aplikacja jest przeznaczona do lokalnego użytku na `127.0.0.1`; ekspozycja sieciowa wymaga osobnego audytu.
- Import plików: limit 25 MB, walidacja struktury XLSX, przetwarzanie lokalne, brak długoterminowego przechowywania oryginalnego pliku.
- Nie ufać zewnętrznym usługom ikon ani źródłom sieciowym; obowiązują allowlisty, limity i walidacja treści.
- Logo i znaki towarowe podlegają swoim licencjom; CC0 kodu nie znosi praw do znaków firmowych.
- Wyniki finansowe i podatkowe mają charakter pomocniczy; wymagają weryfikacji z wyciągami i dokumentami urzędowymi.
- Testy i eksperymenty uruchamiać na bazie testowej lub tymczasowej; nie modyfikować danych produkcyjnych bez kopii.

## 10. Testy, weryfikacja i workflow zmian

### Polecenia kontrolne

```sh
ANALIZATOR_ENV=development .venv/bin/python manage.py check
ANALIZATOR_ENV=development .venv/bin/python manage.py test \
  analizator_majatu.apps.portfolio \
  analizator_majatu.apps.transactions \
  analizator_majatu.apps.wealth
```

- Testować puste dane, brak kursu, brak salda, powtórzenia importów, korekty, daty graniczne i wartości ujemne.
- Dla XIRR sprawdzić niezależnie NPV przy obliczonej stopie.
- Testy migracji i obliczeń uruchamiać na bazie tymczasowej; dane produkcyjne traktować tylko do odczytu.
- Testy parsera i importu powinny obejmować deduplikację, błędne numery rachunku, nierozpoznane wiersze i atomowy rollback.

### Zasady pracy z repozytorium

- Przed zmianą sprawdzić aktualny kod, `git status`, historię i stan środowisk; nie polegać wyłącznie na starym planie.
- Po istotnych decyzjach aktualizować ten plik.
- Nie wpisywać do Git danych wrażliwych ani nie przenosić ich do dokumentacji.
- Nie wykonywać automatycznego `git push`; commit i tag `stable` aktualizować po testach i akceptacji.
- Przed wdrożeniem produkcyjnym zatrzymać działający serwer i użyć `scripts/deploy_prod.sh`.
- Nie kopiować danych demonstracyjnych na produkcję.
- Po zmianach CSS/UI podbić `?v=` w `templates/base.html`.
- Weryfikować oba środowiska oraz porównywać odpowiedzi HTTP i wartości finansowe przed/po zmianach.
- Chronić lokalne dane i nie usuwać archiwów ani kopii bez świadomej decyzji.

## 11. Źródła zewnętrzne

- Django: dokumentacja aplikacji, migracji, transakcji i bezpieczeństwa uploadu.
- GUS: miesięczne wskaźniki cen towarów i usług konsumpcyjnych.
- NBP: API kursów walut.
- Obligacje skarbowe: informacje i listy emisyjne.
- IKE/IKZE: oficjalne obwieszczenia i akty prawne o limitach wpłat.
- Fin Stats: publiczny serwis demonstracyjny wykorzystany jako inspiracja produktowa.
- LogoAPI.sh, Wikimedia Commons, Vemetric, FaviconDL, Icon Horse, Wikidata — zewnętrzne źródła ikon i metadanych, każdorazowo weryfikować regulaminy i licencje.
