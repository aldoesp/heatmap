import path from 'node:path';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { randomBytes, createHash, timingSafeEqual, randomUUID } from 'node:crypto';
import Database from 'better-sqlite3';
import { initializeSessions } from './sessions.js';
import { hashPassword, verifyPassword } from './credentials.js';
import { AppError } from '../utils/AppError.js';

export const legacyDatabase = path.resolve(process.env.DB_PATH || fileURLToPath(new URL('../../data/heatmap.db', import.meta.url)));
export const accountDirectory = legacyDatabase + '.accounts';
const digest = text => createHash('sha256').update(text).digest();
let connection;
export function accounts() {
  if (connection) return connection;
  mkdirSync(accountDirectory, { recursive: true, mode: 0o700 });
  const db = new Database(path.join(accountDirectory, 'accounts.db'));
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(`CREATE TABLE IF NOT EXISTS auth_users (
    id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
    password TEXT NOT NULL, recovery TEXT NOT NULL, legacy INTEGER NOT NULL DEFAULT 0
  );
  CREATE UNIQUE INDEX IF NOT EXISTS one_legacy_owner ON auth_users(legacy) WHERE legacy=1;`);
  initializeSessions(db);
  const filename = path.join(accountDirectory, 'code-proprietaire');
  if (!db.prepare('SELECT 1 FROM auth_users WHERE legacy=1').get()) {
    try { writeFileSync(filename, randomBytes(24).toString('hex') + '\n', { flag: 'wx', mode: 0o600 }); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
  connection = db;
  return db;
}

const normalizedEmail = email => typeof email === 'string' ? email.trim().toLowerCase() : '';
function checkPassword(password) {
  if (typeof password !== 'string' || password.length < 12 || password.length > 256) {
    throw new AppError('Choisis un mot de passe de 12 à 256 caractères.', 400);
  }
}
export function publicUser({ id, name, email, legacy }) { return { id, name, email, legacy: Boolean(legacy) }; }
export async function register({ email, name, password, ownerCode }) {
  email = normalizedEmail(email);
  name = typeof name === 'string' ? name.trim() : '';
  if (!name || name.length > 100 || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new AppError('Vérifie le nom et l’adresse e-mail.', 400);
  checkPassword(password);
  const db = accounts();
  if (ownerCode && (typeof ownerCode !== 'string' || db.prepare('SELECT 1 FROM auth_users WHERE legacy=1').get() ||
      !timingSafeEqual(digest(ownerCode.trim()), digest(readFileSync(path.join(accountDirectory,'code-proprietaire'),'utf8').trim())))) {
    throw new AppError('Code propriétaire invalide ou déjà utilisé.', 400);
  }
  const hash = await hashPassword(password);
  const user = { id: randomUUID(), name, email, legacy: Boolean(ownerCode) };
  const recoveryCode = randomBytes(24).toString('hex');
  try {
    db.prepare('INSERT INTO auth_users(id,email,name,password,recovery,legacy) VALUES(?,?,?,?,?,?)')
      .run(user.id, email, name, hash, digest(recoveryCode).toString('hex'), ownerCode ? 1 : 0);
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') throw new AppError('Adresse déjà utilisée ou espace déjà attribué.', 409);
    throw error;
  }
  return { user, recoveryCode };
}

export async function login({ email, password }) {
  const user = accounts().prepare('SELECT * FROM auth_users WHERE email=?').get(normalizedEmail(email));
  if (typeof password !== 'string' || password.length > 256 || !await verifyPassword(password, user?.password)) {
    throw new AppError('Adresse e-mail ou mot de passe incorrect.', 401);
  }
  if (accounts().prepare('SELECT password FROM auth_users WHERE id=?').pluck().get(user.id) !== user.password) {
    throw new AppError('Reconnecte-toi avec ton nouveau mot de passe.', 401);
  }
  return publicUser(user);
}

export async function recover({ email, password, recoveryCode }) {
  checkPassword(password);
  if (typeof recoveryCode !== 'string' || !/^[a-f0-9]{48}$/.test(recoveryCode)) throw new AppError('Code de récupération invalide.', 400);
  const db = accounts();
  const key = digest(recoveryCode).toString('hex');
  const user = db.prepare('SELECT * FROM auth_users WHERE email=? AND recovery=?').get(normalizedEmail(email), key);
  if (!user) throw new AppError('Code de récupération invalide.', 400);
  const hash = await hashPassword(password);
  const next = randomBytes(24).toString('hex');
  db.transaction(() => {
    if (!db.prepare('UPDATE auth_users SET password=?, recovery=? WHERE id=? AND recovery=?')
        .run(hash, digest(next).toString('hex'), user.id, key).changes) throw new AppError('Code de récupération déjà utilisé.', 400);
    db.prepare('DELETE FROM auth_sessions WHERE user_id=?').run(user.id);
  })();
  return { user: publicUser(user), recoveryCode: next };
}
