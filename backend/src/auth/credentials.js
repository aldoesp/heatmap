import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const deriveKey = promisify(scrypt);
const keyBytes = 64;
const options = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const format = 'scrypt-v1';

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = await deriveKey(password, salt, keyBytes, options);
  return [format, salt.toString('hex'), hash.toString('hex')].join('$');
}

export async function verifyPassword(password, encoded) {
  // Un compte inexistant coûte la même dérivation qu'un mot de passe incorrect.
  const parts = typeof encoded === 'string' ? encoded.split('$') : [];
  const valid = parts.length === 3 && parts[0] === format &&
    /^[0-9a-f]{32}$/.test(parts[1]) && /^[0-9a-f]{128}$/.test(parts[2]);
  const salt = valid ? Buffer.from(parts[1], 'hex') : Buffer.alloc(16);
  const expected = valid ? Buffer.from(parts[2], 'hex') : Buffer.alloc(keyBytes);
  const candidate = await deriveKey(password, salt, keyBytes, options);
  return timingSafeEqual(expected, candidate) && valid;
}
