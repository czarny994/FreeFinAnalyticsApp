import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const root = path.resolve('.');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'ffa-launcher-test-'));
const bin = path.join(temp, 'bin');
const calls = path.join(temp, 'engine-calls.log');
fs.mkdirSync(bin);
for (const engine of ['docker', 'podman']) {
  fs.writeFileSync(
    path.join(bin, engine),
    `#!/bin/sh\nprintf '%s\\n' "${engine} $*" >> "${calls}"\nexit "\${${engine.toUpperCase()}_FAKE_EXIT:-0}"\n`,
    { mode: 0o755 },
  );
}
const env = {
  ...process.env,
  PATH: `${bin}:${process.env.PATH}`,
  DOCKER_FAKE_EXIT: '0',
  PODMAN_FAKE_EXIT: '0',
};
const pwsh = process.platform === 'win32' ? 'pwsh.exe' : 'pwsh';
const hasPwsh =
  spawnSync(pwsh, ['-NoProfile', '-Command', 'exit 0'], { encoding: 'utf8' }).status === 0;
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

test(
  'default launcher starts production Docker Compose service in background without a prompt',
  { skip: process.platform === 'win32' },
  () => {
    const result = spawnSync('bash', [path.join(root, 'start.sh')], {
      cwd: root,
      env,
      encoding: 'utf8',
      timeout: 10000,
    });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.match(fs.readFileSync(calls, 'utf8'), /docker compose up -d --build/);
    assert.doesNotMatch(result.stdout, /choose a mode|wybierz tryb|Select language/);
  },
);

test(
  'launcher management commands stop, show logs and report service status',
  { skip: process.platform === 'win32' },
  () => {
    fs.writeFileSync(calls, '');
    for (const [command, expected] of [
      ['stop', 'compose down'],
      ['logs', 'compose logs -f --tail=100'],
      ['status', 'compose ps'],
    ]) {
      const result = spawnSync('bash', [path.join(root, 'start.sh'), command], {
        cwd: root,
        env,
        encoding: 'utf8',
        timeout: 10000,
      });
      assert.equal(result.status, 0, `${command}: ${result.stderr || result.stdout}`);
      assert.match(fs.readFileSync(calls, 'utf8'), new RegExp(`docker ${escapeRegex(expected)}`));
    }
  },
);

test('Docker Compose keeps the service configured to restart after host reboots', () => {
  const compose = fs.readFileSync(path.join(root, 'docker-compose.yml'), 'utf8');
  assert.match(compose, /^\s+restart:\s+unless-stopped\s*$/m);
});

test(
  'launcher rejects removed development and legacy mode names',
  { skip: process.platform === 'win32' },
  () => {
    const result = spawnSync('bash', [path.join(root, 'start.sh'), 'development'], {
      cwd: root,
      env,
      encoding: 'utf8',
      timeout: 10000,
    });
    assert.equal(result.status, 2);
    assert.match(result.stderr, /start\|stop\|logs\|status\|package/);
  },
);

test('README presents English first and Polish below with a single default startup', () => {
  const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
  assert.ok(readme.indexOf('## Start the app') < readme.indexOf('## Uruchomienie aplikacji'));
  assert.match(readme, /double-click `start\.bat`/);
  assert.match(readme, /`restart: unless-stopped`/);
  assert.doesNotMatch(readme, /Choose local development, local production/);
});

test('PowerShell launcher documents one default startup command', () => {
  const launcher = fs.readFileSync(path.join(root, 'start.ps1'), 'utf8');
  assert.match(launcher, /\[string\]\$Command = 'start'/);
  assert.match(launcher, /compose up -d --build/);
  assert.doesNotMatch(launcher, /development|production bez/i);
});

test(
  'PowerShell launcher manages Docker Compose',
  { skip: process.platform === 'win32' || !hasPwsh },
  () => {
    fs.writeFileSync(calls, '');
    const launcher = path.join(root, 'start.ps1');
    for (const [args, expected] of [
      [[], 'compose up -d --build'],
      [['status'], 'compose ps'],
      [['stop'], 'compose down'],
    ]) {
      const result = spawnSync(pwsh, ['-NoProfile', '-File', launcher, ...args], {
        cwd: root,
        env,
        encoding: 'utf8',
        timeout: 15000,
      });
      assert.equal(result.status, 0, result.stderr || result.stdout);
      assert.match(fs.readFileSync(calls, 'utf8'), new RegExp(`docker ${escapeRegex(expected)}`));
    }
  },
);

test(
  'default launcher falls back to Podman Compose when Docker is unavailable',
  { skip: process.platform === 'win32' },
  () => {
    fs.writeFileSync(calls, '');
    const result = spawnSync('bash', [path.join(root, 'start.sh')], {
      cwd: root,
      env: { ...env, DOCKER_FAKE_EXIT: '1' },
      encoding: 'utf8',
      timeout: 10000,
    });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.match(fs.readFileSync(calls, 'utf8'), /podman compose up -d --build/);
    assert.match(result.stdout, /podman/i);
  },
);

test(
  'PowerShell launcher falls back to Podman Compose when Docker is unavailable',
  { skip: process.platform === 'win32' || !hasPwsh },
  () => {
    fs.writeFileSync(calls, '');
    const result = spawnSync(pwsh, ['-NoProfile', '-File', path.join(root, 'start.ps1')], {
      cwd: root,
      env: { ...env, DOCKER_FAKE_EXIT: '1' },
      encoding: 'utf8',
      timeout: 15000,
    });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.match(fs.readFileSync(calls, 'utf8'), /podman compose up -d --build/);
    assert.match(result.stdout, /podman/i);
  },
);

test.after(() => fs.rmSync(temp, { recursive: true, force: true }));
