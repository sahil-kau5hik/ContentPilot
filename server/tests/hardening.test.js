import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { Writable } from 'node:stream';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { env } from '../config/env.js';
import app from '../app.js';
import User from '../models/User.js';
import PublishLog from '../models/PublishLog.js';
import { errorHandler } from '../middleware/error.js';
import { createRequestLogger } from '../utils/logging.js';
import { registrationDecision } from '../config/registration.js';

let server, base, token, userId;
const call = (path, { method = 'GET', body, raw, headers = {}, auth = token } = {}) =>
  fetch(base + path, {
    method,
    headers: { ...(raw === undefined && body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(auth ? { Authorization: `Bearer ${auth}` } : {}), ...headers },
    body: raw !== undefined ? raw : body !== undefined ? JSON.stringify(body) : undefined,
  });

before(async () => {
  await mongoose.connect(env.mongoUri);
  await mongoose.connection.dropDatabase();
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
  const r = await (await call('/auth/register', { method: 'POST', body: { name: 'Hard', email: 'hard@x.com', password: 'password123' }, auth: null })).json();
  token = r.token; userId = r.user.id;
});
after(async () => {
  server.close();
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

// ---- input types ---------------------------------------------------------------------
test('JSON objects/arrays are never coerced into strings and accepted', async () => {
  const bad = [
    ['/auth/register', { name: { a: 1 }, email: 'o1@x.com', password: 'password123' }],
    ['/auth/register', { name: 'ok', email: { $gt: '' }, password: 'password123' }],
    ['/auth/register', { name: 'ok', email: 'o2@x.com', password: ['password123'] }],
    ['/auth/register', { name: ['a'], email: 'o3@x.com', password: 'password123' }],
    ['/auth/login', { email: { $ne: null }, password: 'x' }],
    ['/auth/login', { email: 'hard@x.com', password: { $ne: 'x' } }],
    ['/auth/login', { email: 'hard@x.com', password: ['password123'] }],
  ];
  for (const [path, body] of bad) assert.equal((await call(path, { method: 'POST', body, auth: null })).status, 422, JSON.stringify(body));
  assert.equal(await User.countDocuments(), 1);                     // nothing sneaked in
  for (const body of [{ name: { a: 1 }, startDate: '2026-12-10' }, { name: 'ok', description: { a: 1 }, startDate: '2026-12-10' }, { name: 'ok', startDate: { a: 1 } }, { name: 'ok', startDate: '2026-12-10', github: { repo: { a: 1 } } }, { name: 'ok', startDate: '2026-12-10', github: { folder: ['..'] } }]) {
    assert.equal((await call('/campaigns', { method: 'POST', body })).status, 422, JSON.stringify(body));
  }
});

test('query-string operators cannot change a database filter, and repeated parameters are refused', async () => {
  const oid = () => new mongoose.Types.ObjectId();
  const base0 = { userId, campaignId: oid(), contentId: oid(), campaignName: 'C', dayNumber: 1, platform: 'github' };
  await PublishLog.create([{ ...base0, status: 'published' }, { ...base0, status: 'failed' }]);

  // If "status[$ne]=published" were applied as an operator it would hide the published row. It must be inert.
  const plain = await (await call('/history')).json();
  const injected = await (await call('/history?status[$ne]=published')).json();
  assert.equal(plain.total, 2);
  assert.equal(injected.total, 2);
  assert.equal((await (await call('/history?campaign[$ne]=1')).json()).total, 2);
  assert.equal((await (await call('/history?limit[$gt]=1')).json()).total, 2);

  for (const q of ['status=published&status=failed', 'platform=github&platform=linkedin', 'campaign=a&campaign=b', 'limit=5&limit=6']) {
    assert.equal((await call(`/history?${q}`)).status, 422, q);
  }
  assert.equal((await call('/history?status=published')).status, 200);
});

test('malformed and oversized JSON get clean, generic errors', async () => {
  let r = await call('/auth/login', { method: 'POST', raw: '{"email": ', auth: null });
  assert.deepEqual([r.status, (await r.json()).message], [400, 'The request body is not valid JSON']);
  r = await call('/auth/login', { method: 'POST', raw: JSON.stringify({ email: 'a@b.co', password: 'x'.repeat(2_000_000) }), auth: null });
  assert.deepEqual([r.status, (await r.json()).message], [413, 'The request body is too large']);
  r = await call('/nope?token=SECRET');
  const body = await r.json();
  assert.equal(r.status, 404);
  assert.ok(!JSON.stringify(body).includes('SECRET'));               // the query string is not echoed back
});

// ---- authentication ------------------------------------------------------------------
test('forged, expired, wrong-secret and orphaned tokens are rejected', async () => {
  const good = (await call('/auth/me')).status;
  assert.equal(good, 200);
  const none = `${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${Buffer.from(JSON.stringify({ id: userId })).toString('base64url')}.`;
  const cases = {
    'alg=none': none,
    'expired': jwt.sign({ id: userId }, env.jwtSecret, { expiresIn: -10 }),
    'wrong secret': jwt.sign({ id: userId }, 'x'.repeat(40)),
    'oauth state used as login': jwt.sign({ sub: userId, provider: 'github', purpose: 'oauth' }, env.jwtSecret, { expiresIn: '5m' }),
    'unknown user': jwt.sign({ id: new mongoose.Types.ObjectId().toString() }, env.jwtSecret),
    'garbage': 'not.a.token',
  };
  for (const [name, t] of Object.entries(cases)) assert.equal((await call('/auth/me', { auth: t })).status, 401, name);
  assert.equal((await call('/auth/me', { auth: null })).status, 401);
  assert.equal((await call('/auth/me', { auth: null, headers: { Authorization: 'Basic abc' } })).status, 401);
});

test('every protected route rejects an unauthenticated request', async () => {
  const id = new mongoose.Types.ObjectId().toString();
  const routes = [
    ['GET', '/auth/me'], ['GET', '/dashboard/stats'], ['GET', '/dashboard/today'], ['GET', '/dashboard/activity'], ['GET', '/dashboard/overdue'],
    ['GET', '/campaigns'], ['POST', '/campaigns'], ['GET', `/campaigns/${id}`], ['PUT', `/campaigns/${id}`], ['DELETE', `/campaigns/${id}`],
    ['GET', `/campaigns/${id}/content`], ['GET', `/campaigns/${id}/history`], ['POST', `/campaigns/${id}/validate`], ['POST', `/campaigns/${id}/content/bulk`],
    ['GET', `/content/${id}`], ['PUT', `/content/${id}`], ['GET', `/content/${id}/status`], ['POST', `/content/${id}/publish`],
    ['POST', `/content/${id}/retry/github`], ['POST', `/content/${id}/retry/linkedin`], ['POST', `/content/${id}/resolve/linkedin`],
    ['GET', '/history'], ['GET', '/integrations'], ['GET', '/integrations/github/connect'], ['GET', '/integrations/linkedin/connect'],
    ['GET', '/integrations/github/repos'], ['GET', '/integrations/github/repos/a/b/branches'], ['DELETE', '/integrations/github'], ['DELETE', '/integrations/linkedin'],
  ];
  for (const [method, path] of routes) {
    const r = await call(path, { method, auth: null });
    assert.equal(r.status, 401, `${method} ${path} -> ${r.status}`);
  }
});

// ---- registration policy -------------------------------------------------------------
test('registration policy: allow-list, closed-by-default in production, open in development', async () => {
  const keep = { ...process.env };
  const restore = () => { for (const k of ['ALLOWED_EMAILS', 'REGISTRATION_OPEN', 'NODE_ENV']) keep[k] === undefined ? delete process.env[k] : (process.env[k] = keep[k]); };
  try {
    delete process.env.ALLOWED_EMAILS; delete process.env.REGISTRATION_OPEN;
    process.env.NODE_ENV = 'production';
    assert.equal(registrationDecision('a@x.com').ok, false);                        // closed by default in production
    process.env.REGISTRATION_OPEN = 'true';
    assert.equal(registrationDecision('a@x.com').ok, true);
    process.env.NODE_ENV = 'development'; delete process.env.REGISTRATION_OPEN;
    assert.equal(registrationDecision('a@x.com').ok, true);                         // open in development
    process.env.REGISTRATION_OPEN = 'false';
    assert.equal(registrationDecision('a@x.com').ok, false);
    process.env.ALLOWED_EMAILS = ' Me@X.com , you@y.com ';
    assert.equal(registrationDecision('me@x.com').ok, true);                        // case-insensitive
    assert.equal(registrationDecision('stranger@x.com').ok, false);

    // and through the real endpoint
    process.env.NODE_ENV = 'test';
    let r = await call('/auth/register', { method: 'POST', auth: null, body: { name: 'N', email: 'stranger@x.com', password: 'password123' } });
    assert.equal(r.status, 403);
    r = await call('/auth/register', { method: 'POST', auth: null, body: { name: 'N', email: 'ME@x.com', password: 'password123' } });
    assert.equal(r.status, 201);
    // a closed server must not reveal whether an address already has an account
    r = await call('/auth/register', { method: 'POST', auth: null, body: { name: 'N', email: 'hard@x.com', password: 'password123' } });
    assert.equal(r.status, 403);
  } finally { restore(); }
});

// ---- headers, CORS, logging, errors --------------------------------------------------
test('security headers, no-store caching and a CORS allow-list', async () => {
  const r = await call('/health', { auth: null, headers: { Origin: 'http://localhost:5173' } });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('x-powered-by'), null);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.match(r.headers.get('cache-control'), /no-store/);
  assert.equal(r.headers.get('access-control-allow-origin'), 'http://localhost:5173');
  assert.deepEqual(await r.json(), { ok: true, database: 'up' });

  const evil = await call('/health', { auth: null, headers: { Origin: 'https://evil.example' } });
  assert.equal(evil.headers.get('access-control-allow-origin'), null);        // browser will block the read
  const pre = await call('/auth/login', { method: 'OPTIONS', auth: null, headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' } });
  assert.equal(pre.headers.get('access-control-allow-origin'), null);
  env.clientUrls.push('https://preview.example.app');                          // CLIENT_URL may list several origins
  const prev = await call('/health', { auth: null, headers: { Origin: 'https://preview.example.app' } });
  assert.equal(prev.headers.get('access-control-allow-origin'), 'https://preview.example.app');
  env.clientUrls.pop();
});

test('request logs never contain query strings (OAuth codes and state)', async () => {
  const lines = [];
  const stream = new Writable({ write(chunk, _e, cb) { lines.push(chunk.toString()); cb(); } });
  const mini = express();
  mini.use(createRequestLogger(stream));
  mini.get('/api/integrations/github/callback', (_req, res) => res.send('ok'));
  const s = mini.listen(0);
  await fetch(`http://127.0.0.1:${s.address().port}/api/integrations/github/callback?code=SECRETCODE&state=SIGNEDSTATE`);
  await new Promise((r) => setTimeout(r, 50));
  s.close();
  const log = lines.join('');
  assert.match(log, /GET \/api\/integrations\/github\/callback 200/);
  assert.ok(!/SECRETCODE|SIGNEDSTATE|code=|state=/.test(log), log);
});

test('unexpected errors are generic in production and never leak internals', async () => {
  const keep = process.env.NODE_ENV;
  const mini = express();
  mini.get('/boom', () => { throw new Error('connection string mongodb://user:PASSWORD@host failed'); });
  mini.use(errorHandler);
  const s = mini.listen(0);
  const origError = console.error; console.error = () => {};
  try {
    process.env.NODE_ENV = 'production';
    const r = await fetch(`http://127.0.0.1:${s.address().port}/boom`);
    const body = await r.json();
    assert.deepEqual([r.status, body], [500, { message: 'Server error' }]);
  } finally { process.env.NODE_ENV = keep; console.error = origError; s.close(); }
});

// ---- brute force (last: it exhausts this process's login quota) -----------------------
test('repeated login attempts are rate limited', async () => {
  let limited = null;
  for (let i = 0; i < 40 && !limited; i += 1) {
    const r = await call('/auth/login', { method: 'POST', auth: null, body: { email: 'hard@x.com', password: 'wrong-password' } });
    if (r.status === 429) limited = r;
    else assert.equal(r.status, 401);
  }
  assert.ok(limited, 'expected a 429 within 40 attempts');
  assert.match((await limited.json()).message, /Too many attempts/);
  assert.ok(limited.headers.get('ratelimit-limit') || limited.headers.get('ratelimit'));
});
