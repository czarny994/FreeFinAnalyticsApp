import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ffa-data-portability-'));
const dbPath = path.join(tmp, 'state.json');
const port = 3291;
const base = `http://127.0.0.1:${port}`;
let server;

test('data backup exports, validates and restores state with a safety copy', async (t) => {
  server = spawn('node', ['server.js'], {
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
    const timer = setTimeout(() => reject(new Error(`startup timeout: ${output}`)), 15000);
    server.stdout.on('data', (chunk) => {
      output += String(chunk);
      if (output.includes('listening')) {
        clearTimeout(timer);
        resolve();
      }
    });
    server.stderr.on('data', (chunk) => {
      output += String(chunk);
    });
    server.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`server exited ${code}: ${output}`));
    });
  });
  t.after(() => {
    server?.kill('SIGTERM');
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  const page = await fetch(`${base}/settings/data/`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Pobierz kopię danych/);

  const exported = await fetch(`${base}/settings/data/export/`);
  assert.equal(exported.status, 200);
  assert.match(exported.headers.get('content-disposition'), /attachment/);
  const backup = await exported.json();
  assert.equal(backup.schemaVersion, 1);
  assert.ok(Array.isArray(backup.modules));
  const originalBytes = fs.readFileSync(dbPath, 'utf8');

  const invalidForm = new FormData();
  invalidForm.set('confirm', 'yes');
  invalidForm.set('backup', new Blob(['{"schemaVersion":1,"modules":"bad"}']), 'bad.json');
  const invalid = await fetch(`${base}/settings/data/import/`, {
    method: 'POST',
    body: invalidForm,
    redirect: 'manual',
  });
  assert.equal(invalid.status, 400);
  assert.equal(fs.readFileSync(dbPath, 'utf8'), originalBytes);

  backup.preferences.language = 'en';
  const validForm = new FormData();
  validForm.set('confirm', 'yes');
  validForm.set('backup', new Blob([JSON.stringify(backup)]), 'portfolio.json');
  const restored = await fetch(`${base}/settings/data/import/`, {
    method: 'POST',
    body: validForm,
    redirect: 'manual',
  });
  assert.equal(restored.status, 303);
  assert.match(restored.headers.get('location'), /imported/);
  const after = JSON.parse(fs.readFileSync(dbPath, 'utf8'));
  assert.equal(after.preferences.language, 'en');
  assert.ok(fs.readdirSync(tmp).some((name) => name.startsWith('state.json.backup-')));

  // Cross-site POST to /settings/language/ must be blocked by CSRF guard
  const csrf = await fetch(`${base}/settings/language/`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'Sec-Fetch-Site': 'cross-site',
    },
    body: 'language=pl',
    redirect: 'manual',
  });
  assert.equal(csrf.status, 403);

  // Protocol-relative referer must not cause open redirect
  const redir = await fetch(`${base}/settings/language/`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Referer: '//evil.example/phish',
    },
    body: 'language=pl',
    redirect: 'manual',
  });
  assert.equal(redir.status, 302);
  assert.equal(redir.headers.get('location'), '/');
});
