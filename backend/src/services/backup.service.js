import { execFile } from 'node:child_process';
import { constants, copyFileSync, mkdirSync, readdirSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { getDb } from '../database/db.js';
import { UPLOADS_DIRECTORY } from './plans.service.js';

const run = promisify(execFile);

function copyUploads(source, destination) {
  mkdirSync(destination, { recursive: true });
  let entries;
  try {
    entries = readdirSync(source, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT' && source === UPLOADS_DIRECTORY) return;
    throw error;
  }
  for (const entry of entries) {
    const from = path.join(source, entry.name);
    const to = path.join(destination, entry.name);
    if (entry.isDirectory()) copyUploads(from, to);
    else if (entry.isFile()) copyFileSync(from, to, constants.COPYFILE_FICLONE);
    else throw new Error('Type de fichier inattendu dans les téléversements.');
  }
}

const restoreInstructions = `Wi-Fi Heatmapper — restauration complète

Depuis l’application, ouvrez Paramètres > Sauvegarde > Importer une sauvegarde.
Choisissez cette archive et confirmez pour remplacer les données de cette instance.

La restauration s’applique au compte connecté. Les autres espaces et les identifiants de connexion sont conservés.
`;

export async function createBackup(preferences, db = getDb(), uploads = UPLOADS_DIRECTORY) {
  const directory = await mkdtemp(path.join(tmpdir(), 'heatmapper-backup-'));
  const cleanup = () => rm(directory, { recursive: true, force: true });
  try {
    const contents = path.join(directory, 'contents');
    await mkdir(contents);
    // Pas de passage à la boucle événementielle entre la capture SQLite et les fichiers.
    db.prepare('VACUUM INTO ?').run(path.join(contents, 'heatmap.db'));
    copyUploads(uploads, path.join(contents, 'uploads'));
    await writeFile(path.join(contents, 'navigateur.json'), JSON.stringify(preferences, null, 2));
    await writeFile(path.join(contents, 'RESTAURATION.txt'), restoreInstructions);
    const archive = path.join(directory, 'backup.tar.gz');
    await run('tar', ['-czf', archive, '-C', contents, 'heatmap.db', 'uploads', 'navigateur.json', 'RESTAURATION.txt']);
    return { archive, cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
}
