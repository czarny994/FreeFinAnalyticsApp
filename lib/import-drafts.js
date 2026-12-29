import fs from 'node:fs';
import path from 'node:path';

const TTL_MS = 2 * 60 * 60 * 1000;

function draftDirectory(dbPath) {
  return `${dbPath}.drafts`;
}

export function saveImportDraft(dbPath, draft) {
  const dir = draftDirectory(dbPath);
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, `${draft.token}.json`);
  const temporary = `${target}.tmp-${process.pid}`;
  fs.writeFileSync(temporary, JSON.stringify(draft), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(temporary, target);
}

export function loadImportDraft(dbPath, token) {
  if (!/^[a-f0-9]{32}$/.test(String(token))) {
    return null;
  }
  const target = path.join(draftDirectory(dbPath), `${token}.json`);
  try {
    const draft = JSON.parse(fs.readFileSync(target, 'utf8'));
    if (!draft || draft.token !== token || Date.now() - Number(draft.createdAt) > TTL_MS) {
      fs.unlinkSync(target);
      return null;
    }
    return draft;
  } catch {
    return null;
  }
}

export function deleteImportDraft(dbPath, token) {
  if (!/^[a-f0-9]{32}$/.test(String(token))) {
    return;
  }
  const target = path.join(draftDirectory(dbPath), `${token}.json`);
  try {
    fs.unlinkSync(target);
  } catch (err) {
    if (err.code !== 'ENOENT') {
      throw err;
    }
  }
}

export function cleanupImportDrafts(dbPath) {
  const dir = draftDirectory(dbPath);
  if (!fs.existsSync(dir)) {
    return;
  }
  for (const name of fs.readdirSync(dir)) {
    if (!/^[a-f0-9]{32}\.json$/.test(name)) {
      continue;
    }
    const target = path.join(dir, name);
    try {
      const draft = JSON.parse(fs.readFileSync(target, 'utf8'));
      if (Date.now() - Number(draft.createdAt) > TTL_MS) {
        fs.unlinkSync(target);
      }
    } catch {
      try {
        fs.unlinkSync(target);
      } catch (err) {
        /* ignore cleanup failure */
      }
    }
  }
}
