import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const VERSION = 1;
const MAX_BYTES = 1024 * 1024;
const RETRY_AFTER_MS = 24 * 60 * 60 * 1000;
let manifestQueue = Promise.resolve();

function safeTicker(value) {
  return String(value || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9._-]/g, '_')
    .slice(0, 40);
}

function readManifest(dataRoot) {
  try {
    const parsed = JSON.parse(
      fs.readFileSync(path.join(dataRoot, 'instrument-icons.json'), 'utf8'),
    );
    return parsed.version === VERSION && parsed.items && typeof parsed.items === 'object'
      ? parsed
      : { version: VERSION, items: {} };
  } catch {
    return { version: VERSION, items: {} };
  }
}

function writeManifest(dataRoot, manifest) {
  fs.mkdirSync(dataRoot, { recursive: true });
  const target = path.join(dataRoot, 'instrument-icons.json');
  const temp = `${target}.${process.pid}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(manifest, null, 2)}\n`);
  fs.renameSync(temp, target);
}

function updateManifest(dataRoot, update) {
  manifestQueue = manifestQueue
    .then(() => {
      const manifest = readManifest(dataRoot);
      update(manifest);
      writeManifest(dataRoot, manifest);
    })
    .catch(() => {});
  return manifestQueue;
}

async function downloadIcon(ticker, dataRoot, token, fetchImpl) {
  const key = safeTicker(ticker);
  if (!key || !token) {
    return false;
  }
  const directory = path.join(dataRoot, 'instrument-icons');
  fs.mkdirSync(directory, { recursive: true });
  try {
    const url = `https://img.logo.dev/${encodeURIComponent(ticker)}?token=${encodeURIComponent(token)}&size=128&format=png`;
    const response = await fetchImpl(url, {
      signal: AbortSignal.timeout(8000),
      headers: { Accept: 'image/png,image/jpeg,image/webp' },
    });
    if (!response.ok) {
      throw new Error(`Logo provider returned ${response.status}`);
    }
    const contentType = String(response.headers.get('content-type') || '')
      .split(';')[0]
      .trim()
      .toLowerCase();
    const extension = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[
      contentType
    ];
    if (!extension) {
      throw new Error('Logo provider returned an unsupported image type');
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    if (!bytes.length || bytes.length > MAX_BYTES) {
      throw new Error('Logo image size is invalid');
    }
    const digest = crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 10);
    const filename = `${key}-${digest}.${extension}`;
    const temp = path.join(directory, `${filename}.${process.pid}.tmp`);
    fs.writeFileSync(temp, bytes);
    fs.renameSync(temp, path.join(directory, filename));
    await updateManifest(dataRoot, (manifest) => {
      manifest.items[key] = {
        ticker: String(ticker).trim().toUpperCase(),
        filename,
        source: 'logo.dev',
        fetched_at: new Date().toISOString(),
        retry_after: 0,
      };
    });
    return true;
  } catch {
    await updateManifest(dataRoot, (manifest) => {
      manifest.items[key] = {
        ...(manifest.items[key] || {}),
        ticker: String(ticker).trim().toUpperCase(),
        source: 'logo.dev',
        fetched_at: new Date().toISOString(),
        retry_after: Date.now() + RETRY_AFTER_MS,
      };
    });
    return false;
  }
}

export function warmInstrumentIconCache(
  instruments,
  dataRoot,
  { token = process.env.LOGO_DEV_TOKEN, fetchImpl = fetch } = {},
) {
  const manifest = readManifest(dataRoot);
  const now = Date.now();
  const jobs = [];
  const result = {};
  const seen = new Set();
  for (const instrument of instruments || []) {
    const ticker = String(instrument?.ticker || '')
      .trim()
      .toUpperCase();
    const key = safeTicker(ticker);
    if (!key) {
      continue;
    }
    const cached = manifest.items[key];
    if (
      cached?.filename &&
      fs.existsSync(path.join(dataRoot, 'instrument-icons', cached.filename))
    ) {
      result[ticker] = `/instrument-icons/${encodeURIComponent(cached.filename)}`;
      continue;
    }
    if (!token || seen.has(key) || (cached?.retry_after && cached.retry_after > now)) {
      continue;
    }
    seen.add(key);
    jobs.push(downloadIcon(ticker, dataRoot, token, fetchImpl));
  }
  if (jobs.length) {
    void Promise.allSettled(jobs);
  }
  return result;
}

export function instrumentIconPath(filename, dataRoot) {
  if (!/^[A-Z0-9._-]{1,48}\.(?:png|jpg|webp)$/i.test(String(filename || ''))) {
    return null;
  }
  const target = path.join(dataRoot, 'instrument-icons', path.basename(filename));
  return fs.existsSync(target) ? target : null;
}
