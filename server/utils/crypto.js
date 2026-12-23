import crypto from 'node:crypto';
import { AppError } from './AppError.js';

// AES-256-GCM. Output format: v1:<iv>:<authTag>:<ciphertext> (base64 parts).
// TOKEN_ENCRYPTION_KEY is 32 random bytes, written as 64 hex characters or as base64 (what Render's generateValue makes).
function parseKey() {
  const k = (process.env.TOKEN_ENCRYPTION_KEY || '').trim();
  if (/^[0-9a-fA-F]{64}$/.test(k)) return Buffer.from(k, 'hex');
  if (/^[A-Za-z0-9+/]{43}=?$/.test(k)) {
    const b = Buffer.from(k, 'base64');
    if (b.length === 32) return b;
  }
  return null;
}

export const isKeyConfigured = () => parseKey() !== null;

function key() {
  const k = parseKey();
  if (!k) throw new AppError('Token encryption is not configured. Set TOKEN_ENCRYPTION_KEY to 32 random bytes (64 hex characters or base64).', 503);
  return k;
}

export function encrypt(plain) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  return ['v1', iv, cipher.getAuthTag(), data].map((p) => (Buffer.isBuffer(p) ? p.toString('base64') : p)).join(':');
}

export function decrypt(payload) {
  const [version, iv, tag, data] = String(payload).split(':');
  if (version !== 'v1' || !iv || !tag || data === undefined) throw new AppError('Stored token is unreadable. Please reconnect the account.', 409);
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64'));
    d.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([d.update(Buffer.from(data, 'base64')), d.final()]).toString('utf8');
  } catch (e) {
    if (e instanceof AppError) throw e;
    // Wrong key or tampered data.
    throw new AppError('Stored token could not be decrypted. Please reconnect the account.', 409);
  }
}
