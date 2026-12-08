import { createHash, randomBytes } from 'node:crypto';

const lifetimeMs = 7 * 24 * 60 * 60 * 1000;
const digest = token => createHash('sha256').update(token).digest('hex');

export function initializeSessions(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS auth_sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_auth_sessions_expiry ON auth_sessions(expires_at)`);
}

export function createSession(db, userId) {
  const token = randomBytes(32).toString('hex');
  const now = Date.now();
  const expiresAt = now + lifetimeMs;
  db.prepare('DELETE FROM auth_sessions WHERE expires_at <= ?').run(now);
  db.prepare('INSERT INTO auth_sessions(token_hash, user_id, expires_at) VALUES (?, ?, ?)')
    .run(digest(token), userId, expiresAt);
  return { token, expiresAt };
}

export function sessionUserId(db, token) {
  if (typeof token !== 'string' || !/^[0-9a-f]{64}$/.test(token)) return null;
  return db.prepare('SELECT user_id FROM auth_sessions WHERE token_hash = ? AND expires_at > ?')
    .pluck().get(digest(token), Date.now()) ?? null;
}

export function revokeSession(db, token) {
  if (typeof token === 'string' && /^[0-9a-f]{64}$/.test(token)) {
    db.prepare('DELETE FROM auth_sessions WHERE token_hash = ?').run(digest(token));
  }
}
