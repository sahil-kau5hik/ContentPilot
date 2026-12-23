import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encrypt, decrypt } from '../utils/crypto.js';

const KEY = 'a'.repeat(64);

test('encrypt/decrypt round trip, unique ciphertexts, no plaintext inside', () => {
  process.env.TOKEN_ENCRYPTION_KEY = KEY;
  const a = encrypt('gho_secret_token');
  const b = encrypt('gho_secret_token');
  assert.notEqual(a, b);
  assert.ok(!a.includes('gho_secret_token'));
  assert.equal(decrypt(a), 'gho_secret_token');
  assert.equal(decrypt(encrypt('')), '');
});

test('tampered data and wrong keys are rejected', () => {
  process.env.TOKEN_ENCRYPTION_KEY = KEY;
  const enc = encrypt('token');
  const parts = enc.split(':');
  const flipped = Buffer.from(parts[3], 'base64'); flipped[0] ^= 1;
  assert.throws(() => decrypt([parts[0], parts[1], parts[2], flipped.toString('base64')].join(':')), /could not be decrypted/);
  assert.throws(() => decrypt('garbage'), /unreadable/);
  process.env.TOKEN_ENCRYPTION_KEY = 'b'.repeat(64);
  assert.throws(() => decrypt(enc), /could not be decrypted/);
});

test('a base64 key (what Render generates) works the same as hex', () => {
  process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64'); // 44 characters
  assert.equal(decrypt(encrypt('abc')), 'abc');
  process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(24, 7).toString('base64'); // wrong length
  assert.throws(() => encrypt('x'), /not configured/);
  process.env.TOKEN_ENCRYPTION_KEY = KEY;
});

test('missing or malformed key gives a clear error', () => {
  for (const bad of ['', 'short', 'z'.repeat(64)]) {
    process.env.TOKEN_ENCRYPTION_KEY = bad;
    assert.throws(() => encrypt('x'), /not configured/);
  }
  process.env.TOKEN_ENCRYPTION_KEY = KEY;
});
