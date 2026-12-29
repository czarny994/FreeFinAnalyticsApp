import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ejs from 'ejs';
import { normalizeLanguage, updateLanguagePreference } from '../lib/language.js';

const root = process.cwd();
const script = fs.readFileSync(path.join(root, 'static/js/i18n.js'), 'utf8');
const dictionary = new Map(
  [...script.matchAll(/'((?:[^'\\]|\\.)*)'\s*:\s*'((?:[^'\\]|\\.)*)'/g)].map((m) => [m[1], m[2]]),
);

test('English dictionary translates core labels from every major screen', () => {
  const examples = [
    'Dashboard',
    'Moduły',
    'Kalkulatory i dane',
    'Analiza i plan',
    'Import XTB',
    'Dywidendy',
    'Struktura majątku',
    'Wynik i stopa zwrotu',
    'Importuj raport',
    'Symulacja obligacji',
    'Historia wypłat',
    'Nie udało się przeanalizować pliku',
    'Brak kompletnych raportów i sald XTB.',
    'WARTOŚĆ BRUTTO',
    'Przed opłatą i podatkiem',
    'NETTO PRZY WCZEŚNIEJSZYM WYKUPIE',
    'Narosłe i skapitalizowane odsetki',
    'Wypłacone odsetki brutto',
    'Netto przy wykupie',
    'Co to są moduły i jak z nich korzystać?',
    'Dodaj moduł:',
    'Aktualizuj wartość:',
    'Popraw błąd:',
  ];
  for (const text of examples) {
    assert.ok(dictionary.has(text), `Missing English translation for: ${text}`);
  }
  assert.equal(dictionary.get('Struktura majątku'), 'Asset allocation');
  assert.equal(dictionary.get('Nie udało się przeanalizować pliku'), 'Could not analyze the file');
});

test('shared page head renders English language metadata and selector state', async () => {
  const html = await ejs.renderFile(path.join(root, 'views/partials/head.ejs'), {
    language: 'en',
    pageTitle: 'Portfolio',
    activeNav: 'portfolio',
    appEnv: 'production',
  });
  assert.match(html, /<html lang="en">/);
  assert.match(html, /<option value="en" selected>English<\/option>/);
  assert.match(html, /<option value="pl"\s*>Polski<\/option>/);
});

test('English translator is loaded globally after page content', () => {
  const foot = fs.readFileSync(path.join(root, 'views/partials/foot.ejs'), 'utf8');
  assert.match(foot, /\/static\/js\/i18n\.js/);
  assert.ok(foot.indexOf('i18n.js') > foot.indexOf('import-ui.js'));
});

test('language preference accepts supported values and persists the selection', () => {
  const store = { preferences: { language: 'pl' } };
  let persistCalls = 0;
  const persist = () => {
    persistCalls += 1;
  };

  assert.equal(normalizeLanguage('en'), 'en');
  assert.equal(normalizeLanguage('pl'), 'pl');
  assert.equal(normalizeLanguage('unsupported'), 'pl');
  assert.equal(updateLanguagePreference(store, 'en', persist), 'en');
  assert.equal(store.preferences.language, 'en');
  assert.equal(persistCalls, 1);
  assert.equal(updateLanguagePreference(store, 'unsupported', persist), 'pl');
  assert.equal(store.preferences.language, 'pl');
  assert.equal(persistCalls, 2);
});

test('wealth modules page explains what modules are and how to use them', async () => {
  const html = await ejs.renderFile(path.join(root, 'views/wealth/list.ejs'), {
    query: '',
    instruments: [],
    modules: [],
    fmt: { pln: (value) => String(value), formatDatePL: (value) => value },
    appEnv: 'production',
    language: 'pl',
    messages: [],
    projectOrigin: 'test',
    projectAuthor: 'test',
  });
  assert.match(html, /Co to są moduły/);
  assert.match(html, /Dodawaj własne składniki majątku/);
  assert.match(html, /Aktualizuj wartość/);
  assert.match(html, /Zakończ śledzenie/);
});
