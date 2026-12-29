import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TarArchive, ZipArchive } from 'archiver';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
const baseName = `${pkg.name}-v${pkg.version}`;
const archiveRoot = pkg.name;

const ROOT_FILES = [
  { name: 'package.json', mode: 0o644 },
  { name: 'package-lock.json', mode: 0o644, optional: true },
  { name: 'server.js', mode: 0o644 },
  { name: 'Dockerfile', mode: 0o644 },
  { name: '.dockerignore', mode: 0o644 },
  { name: 'docker-compose.yml', mode: 0o644 },
  { name: '.env.example', mode: 0o644 },
  { name: '.gitignore', mode: 0o644 },
  { name: 'README.md', mode: 0o644 },
  { name: 'LICENSE', mode: 0o644, optional: true },
  { name: 'NOTICE', mode: 0o644, optional: true },
  { name: 'start.sh', mode: 0o755 },
  { name: 'start.bat', mode: 0o644 },
  { name: 'start.ps1', mode: 0o644 },
];

const INCLUDE_DIRS = ['lib', 'views', 'static', 'scripts'];

function addProjectContents(archive) {
  for (const item of ROOT_FILES) {
    const abs = path.join(ROOT_DIR, item.name);
    if (!fs.existsSync(abs)) {
      if (item.optional) {
        continue;
      }
      throw new Error(`Brak wymaganego pliku do spakowania: ${item.name}`);
    }
    archive.file(abs, {
      name: path.posix.join(archiveRoot, item.name),
      mode: item.mode,
    });
  }

  for (const dir of INCLUDE_DIRS) {
    const absDir = path.join(ROOT_DIR, dir);
    if (!fs.existsSync(absDir)) {
      continue;
    }
    archive.directory(absDir, path.posix.join(archiveRoot, dir));
  }
}

function buildArchive(outPath, format, options = {}) {
  return new Promise((resolve, reject) => {
    const output = fs.createWriteStream(outPath);
    const archive = format === 'zip' ? new ZipArchive(options) : new TarArchive(options);

    output.on('close', () => resolve(archive.pointer()));
    archive.on('warning', (err) => {
      if (err.code !== 'ENOENT') {
        reject(err);
      }
    });
    archive.on('error', reject);

    archive.pipe(output);
    addProjectContents(archive);
    archive.finalize();
  });
}

async function main() {
  fs.mkdirSync(DIST_DIR, { recursive: true });

  const zipPath = path.join(DIST_DIR, `${baseName}.zip`);
  const tgzPath = path.join(DIST_DIR, `${baseName}.tar.gz`);

  const [zipBytes, tgzBytes] = await Promise.all([
    buildArchive(zipPath, 'zip', { zlib: { level: 9 } }),
    buildArchive(tgzPath, 'tar', { gzip: true, gzipOptions: { level: 9 } }),
  ]);

  console.log(`Utworzono paczki uruchomieniowe w ${DIST_DIR}:`);
  console.log(`  - ${path.basename(zipPath)} (${(zipBytes / 1024).toFixed(1)} KB)`);
  console.log(`  - ${path.basename(tgzPath)} (${(tgzBytes / 1024).toFixed(1)} KB)`);
}

main().catch((err) => {
  console.error(`Błąd budowania paczki: ${err.message}`);
  process.exit(1);
});
