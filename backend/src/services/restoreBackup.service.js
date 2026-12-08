import path from 'node:path';
import { createWriteStream, existsSync, renameSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';
import tar from 'tar-stream';
import { getDb } from '../database/db.js';
import { memoryCache } from '../cache/memoryCache.js';
import { commitDataTransaction } from '../cache/dataRevision.js';
import { AppError } from '../utils/AppError.js';
import { UPLOADS_DIRECTORY } from './plans.service.js';

const invalid = () => new AppError('Sauvegarde .tar.gz invalide ou incompatible.', 400);
const prefKeys = new Set(['heatmap:theme', 'heatmap:activePlanId', 'heatmap:radiusPx', 'upload:plan']);

async function unpack(input, stage) {
  const extract = tar.extract();
  const seen = new Set();
  let bytes = 0;
  const consume = async () => {
    for await (const entry of extract) {
      const { name, type, size } = entry.header;
      const key = type === 'directory' ? name.replace(/\/$/, '') : name;
      const parts = key.split('/');
      const isUpload = parts[0] === 'uploads';
      if (parts.some(p => !p || p === '..' || p === '.') || key.includes('\\') ||
          seen.has(key) || !['file', 'directory'].includes(type) ||
          (isUpload ? parts.length === 1 && type !== 'directory' :
            type !== 'file' || !['heatmap.db', 'navigateur.json', 'RESTAURATION.txt'].includes(key))) throw invalid();
      seen.add(key);
      bytes += size;
      if (bytes > 8 * 1024 ** 3 || seen.size > 100000 ||
          (key === 'navigateur.json' && size > 32 * 1024 ** 2)) {
        throw new AppError('La sauvegarde dépasse la limite de restauration.', 413);
      }
      const target = path.join(stage, key);
      if (type === 'directory') {
        await mkdir(target, { recursive: true });
        entry.resume();
      } else {
        await mkdir(path.dirname(target), { recursive: true });
        await pipeline(entry, createWriteStream(target, { flags: 'wx', mode: 0o600 }));
      }
    }
  };
  // Ne pas détruire la requête HTTP en cas d’archive invalide : le client doit recevoir le message.
  const unzip = createGunzip();
  const forwardError = error => unzip.destroy(error);
  input.on('error', forwardError);
  try {
    const draining = pipeline(unzip, extract);
    input.pipe(unzip);
    await Promise.all([draining, consume()]);
    if (!['uploads', 'navigateur.json', 'heatmap.db'].every(key => seen.has(key))) throw invalid();
  } catch (error) {
    extract.destroy();
    unzip.destroy();
    input.unpipe(unzip);
    input.resume();
    if (error instanceof AppError || error.code === 'ENOSPC') throw error;
    throw invalid();
  } finally {
    input.off('error', forwardError);
  }
}

function tables(db, schema) {
  const rows = db.pragma(schema + '.table_list').filter(r => r.name !== 'sqlite_schema');
  if (rows.some(r => r.type !== 'table')) throw invalid();
  return rows.map(r => r.name).sort();
}

function replaceData(db, stage, uploads) {
  const previous = path.join(stage, 'previous-uploads');
  let movedOld = false;
  let movedNew = false;
  db.prepare('ATTACH DATABASE ? AS restored').run(path.join(stage, 'heatmap.db'));
  try {
    const names = tables(db, 'main');
    const savedTables = tables(db, 'restored');
    const optionalTables = ['simulation_scenarios', 'ping_stats'];
    if (savedTables.some(name => !names.includes(name)) ||
        names.some(name => !savedTables.includes(name) && !optionalTables.includes(name))) throw invalid();
    const inserts = names.map(name => {
      const table = '"' + name.replaceAll('"', '""') + '"';
      if (!savedTables.includes(name)) return { table, sql: null };
      const columns = schema => db.pragma(schema + '.table_xinfo(' + table + ')');
      const current = columns('main');
      const saved = columns('restored');
      if (saved.some(c => c.hidden || !current.some(dest => dest.name === c.name && dest.type === c.type)) ||
          current.some(c => !saved.some(src => c.name === src.name) &&
            !['plans.meters_per_pixel', 'scans.gateway_jitter_ms'].includes(name + '.' + c.name))) throw invalid();
      const list = saved.map(c => '"' + c.name.replaceAll('"', '""') + '"').join(', ');
      return { table, sql: 'INSERT INTO main.' + table + ' (' + list + ') SELECT ' + list + ' FROM restored.' + table };
    });
    if (db.pragma('restored.quick_check', { simple: true }) !== 'ok') throw invalid();
    commitDataTransaction(db, () => {
      db.pragma('defer_foreign_keys = ON');
      for (const { table } of inserts) db.exec('DELETE FROM main.' + table);
      for (const { table, sql } of inserts) {
        // Les insertions AUTOINCREMENT recréent les séquences. Restaurer ensuite leurs valeurs exactes.
        if (sql && table !== '"sqlite_sequence"') db.exec(sql);
      }
      db.exec('DELETE FROM main.sqlite_sequence; INSERT INTO main.sqlite_sequence SELECT * FROM restored.sqlite_sequence');
      if (db.pragma('main.foreign_key_check').length) throw invalid();
      if (existsSync(uploads)) {
        renameSync(uploads, previous);
        movedOld = true;
      }
      renameSync(path.join(stage, 'uploads'), uploads);
      movedNew = true;
    });
    memoryCache.clear();
  } catch (error) {
    if (movedNew) renameSync(uploads, path.join(stage, 'uploads'));
    if (movedOld) renameSync(previous, uploads);
    if (error.code?.startsWith('SQLITE_') && !['SQLITE_FULL', 'SQLITE_BUSY'].includes(error.code)) throw invalid();
    throw error;
  } finally {
    db.exec('DETACH DATABASE restored');
  }
}

export async function restoreBackup(input, db = getDb(), uploads = UPLOADS_DIRECTORY) {
  const stage = await mkdtemp(path.join(path.dirname(path.resolve(uploads)), '.restore-'));
  try {
    await unpack(input, stage);
    let preferences;
    try {
      preferences = JSON.parse(await readFile(path.join(stage, 'navigateur.json'), 'utf8'));
    } catch { throw invalid(); }
    if (!preferences || Array.isArray(preferences) || typeof preferences !== 'object' ||
        !Object.entries(preferences).every(([k, v]) => prefKeys.has(k) && typeof v === 'string')) throw invalid();
    replaceData(db, stage, uploads);
    return { preferences };
  } finally {
    await rm(stage, { force: true, recursive: true });
  }
}
