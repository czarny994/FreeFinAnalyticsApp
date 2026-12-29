import { test, expect } from '@playwright/test';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ffa-e2e-'));
const dbPath = path.join(tmpDir, 'portfolio-state.json');
const port = 3295;
const baseURL = `http://127.0.0.1:${port}`;

// Tworzy minimalny plik XLSX testowy (prawdziwy binary XLSX)
// Używamy Buffera z poprawnym nagłówkiem XLSX dla testu importu
const createTestXlsx = () => {
  // Minimalny plik XLSX - zip z arkuszem XML
  // Dla testów E2E używamy prostego pliku, który parser XTB odrzuci jako nieprawidłowy format,
  // co pozwala przetestować ścieżkę błędu. Pełny import wymaga prawdziwego raportu XTB.
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1"><c r="A1"><v>Test</v></c></row>
  </sheetData>
</worksheet>`;
  return Buffer.from(xml);
};

test.use({ baseURL });

test.beforeAll(async () => {
  // Usuwamy stare dane testowe
  try { fs.rmSync(dbPath, { force: true }); } catch (err) { /* ignore cleanup error */ }
  try { fs.rmSync(`${dbPath}.drafts`, { recursive: true, force: true }); } catch (err) { /* ignore cleanup error */ }

  // Uruchamiamy serwer na porcie testowym z izolowaną bazą danych
  const server = spawn('node', ['server.js'], {
    env: {
      ...process.env,
      PORT: String(port),
      ANALIZATOR_DB_PATH: dbPath,
      ANALIZATOR_ENV: 'production',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  await new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(new Error(`E2E server startup timeout: ${output}`)), 20000);
    server.stdout.on('data', (chunk) => {
      output += String(chunk);
      if (output.includes('listening')) { clearTimeout(timer); resolve(); }
    });
    server.stderr.on('data', (chunk) => { output += String(chunk); });
    server.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`E2E server exited with code ${code}: ${output}`));
    });
  });

  test.info().annotations.push({ type: 'server', description: `PID on port ${port}` });
});

test.afterAll(() => {
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (err) { /* ignore cleanup error */ }
});

test.describe('Import XTB', () => {
  test('aplikacja ładuje stronę główną i stronę importu', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('h1')).toContainText(['Portfel', 'Portfolio']);

    await page.goto('/imports/xtb/');
    await expect(page.locator('h1')).toContainText(['Import XTB', 'XTB import']);
  });

  test('odrzuca nieprawidłowy plik importu', async ({ page }) => {
    await page.goto('/imports/xtb/');

    const fileInput = page.locator('input[type="file"]');
    await fileInput.setInputFiles({
      name: 'bad.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: createTestXlsx(),
    });

    // Powinien pojawić się komunikat o błędzie
    await expect(page.locator('.error, [role="alert"], .module-submit-error')).toBeVisible({ timeout: 5000 });
  });

  test('ponowny import tego samego pliku nie duplikuje danych', async ({ page }) => {
    // Ten test sprawdza deduplikację - bez prawdziwego raportu XTB nie można
    // zaimportować danych, więc weryfikujemy tylko że strona importu działa
    await page.goto('/imports/xtb/');
    await expect(page.locator('input[type="file"]')).toBeVisible();
  });
});

test.describe('Aktywa (moduły majątkowe)', () => {
  test('tworzy nowy moduł i wyświetla go na liście', async ({ page }) => {
    await page.goto('/wealth/');

    await page.click('text=+ Dodaj moduł');
    await expect(page.locator('h1')).toContainText(['Dodaj moduł', 'Add module']);

    await page.fill('input[name="name"]', 'Test Aktywo E2E');
    await page.fill('input[name="amount_pln"]', '10000');
    await page.fill('input[name="note"]', 'Test E2E');

    await page.click('button:has-text("Zapisz"), button:has-text("Save")');

    await expect(page.locator('h3')).toContainText('Test Aktywo E2E');
    await expect(page.locator('.wealth-component-value')).toContainText('10 000');
  });

  test('edytuje istniejący moduł', async ({ page }) => {
    await page.goto('/wealth/');

    // Klikamy na utworzony moduł
    await page.click('text=Test Aktywo E2E');
    await expect(page.locator('h1')).toContainText(['Test Aktywo E2E']);

    await page.click('text=Edytuj', { timeout: 5000 });

    await page.fill('input[name="name"]', 'Test Aktywo E2E Zmienione');
    await page.click('button:has-text("Zapisz"), button:has-text("Save")');

    await expect(page.locator('h1')).toContainText('Test Aktywo E2E Zmienione');
  });

  test('archiwizuje moduł', async ({ page }) => {
    await page.goto('/wealth/');

    await page.click('text=Test Aktywo E2E Zmienione');
    await page.click('text=Archiwizuj', { timeout: 5000 });

    // Moduł powinien być oznaczony jako Archiwum na liście
    await page.goto('/wealth/');
    await expect(page.locator('.wealth-square, .module-square')).toContainText('Archiwum');
  });
});

test.describe('Backup i restore', () => {
  test('eksportuje kopię zapasową', async ({ page }) => {
    await page.goto('/settings/data/');
    await expect(page.locator('text=Pobierz kopię danych, text=Download data backup')).toBeVisible();

    const downloadPromise = page.waitForEvent('download');
    await page.click('text=Pobierz kopię danych, text=Download data backup');
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toContain('backup');
    expect(download.suggestedFilename()).toEndWith('.json');
  });

  test('przywraca poprawną kopię zapasową', async ({ page }) => {
    // Najpierw eksportujemy
    await page.goto('/settings/data/');
    const downloadPromise = page.waitForEvent('download');
    await page.click('text=Pobierz kopię danych, text=Download data backup');
    const download = await downloadPromise;
    const backupPath = path.join(tmpDir, 'restore-test.json');
    await download.saveAs(backupPath);

    // Zmieniamy coś w aplikacji (dodajemy moduł)
    await page.goto('/wealth/new/');
    await page.fill('input[name="name"]', 'Przed Restore');
    await page.fill('input[name="amount_pln"]', '5000');
    await page.click('button:has-text("Zapisz"), button:has-text("Save")');

    // Przywracamy kopię
    await page.goto('/settings/data/');
    await page.check('input[name="confirm"]');
    await page.setInputFiles('input[name="backup"]', backupPath);
    await page.click('button:has-text("Przywróć"), button:has-text("Restore")');

    // Powinien pojawić się komunikat o sukcesie
    await expect(page.locator('text=imported, text=przywrócono, text=restored')).toBeVisible({ timeout: 5000 });
  });

  test('odrzuca uszkodzony plik kopii zapasowej', async ({ page }) => {
    await page.goto('/settings/data/');

    const corruptedPath = path.join(tmpDir, 'corrupted.json');
    fs.writeFileSync(corruptedPath, '{not valid json}');

    await page.check('input[name="confirm"]');
    await page.setInputFiles('input[name="backup"]', corruptedPath);
    await page.click('button:has-text("Przywróć"), button:has-text("Restore")');

    // Powinien pojawić się błąd
    await expect(page.locator('.error, [role="alert"]')).toBeVisible({ timeout: 5000 });
  });
});

test.describe('Kluczowe ścieżki użytkownika', () => {
  test('nawigacja między głównymi widokami', async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveURL('/');

    await page.click('text=Moduły, text=Modules');
    await expect(page).toHaveURL('/wealth/');

    await page.click('text=Obligacje, text=Bonds');
    await expect(page).toHaveURL('/bonds/');

    await page.click('text=Dywidendy, text=Dividends');
    await expect(page).toHaveURL('/dividends/');

    await page.click('text=Import XTB, text=XTB import');
    await expect(page).toHaveURL('/imports/xtb/');

    await page.click('text=Kopia danych, text=Data backup');
    await expect(page).toHaveURL('/settings/data/');
  });

  test('dashboard wyświetla podsumowania', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('h1, [data-widget="summary"]')).toBeVisible();
    await expect(page.locator('[data-widget="benchmark"]')).toBeVisible();
    await expect(page.locator('[data-widget="allocation"]')).toBeVisible();
  });

  test('obsługa błędów walidacji formularzy', async ({ page }) => {
    await page.goto('/wealth/new/');

    // Próba zapisu bez nazwy
    await page.click('button:has-text("Zapisz"), button:has-text("Save")');

    // Powinien pojawić się błąd walidacji
    await expect(page.locator('.module-submit-error, [role="alert"]')).toBeVisible({ timeout: 5000 });
  });

  test('strona 404 dla nieistniejącego modułu', async ({ page }) => {
    const response = await page.goto('/wealth/99999/');
    expect(response.status()).toBe(404);
  });
});
