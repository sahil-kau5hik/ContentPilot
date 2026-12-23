import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import app from '../app.js';
import DailyContent from '../models/DailyContent.js';
import Integration from '../models/Integration.js';
import PublishLog from '../models/PublishLog.js';
import { setStorage } from '../services/storage.js';
import { decrypt, encrypt } from '../utils/crypto.js';
import { startFakeLinkedin } from './helpers/fakeLinkedin.js';

const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 7), Buffer.from([0xff, 0xd9])]);
const TEXT = 'Solved Two Sum (hash map) in O(n).\n\nWhy it works: snake_case or not, lookups are O(1) [amortised].\n#DSA #Day1';

class MemoryStorage {
  constructor() { this.files = new Map(); }
  async upload(p, b) { this.files.set(p, b); return `https://files.test/${p}`; }
  async remove(ps) { ps.forEach((p) => this.files.delete(p)); }
  async download(p) { if (!this.files.has(p)) throw new Error('missing'); return this.files.get(p); }
}

let li, server, base, tokenA, tokenB, userA, campaignId, items;
const auth = (t) => ({ Authorization: `Bearer ${t}` });
const api = (path, token, opts = {}) => fetch(base + path, { ...opts, headers: { 'Content-Type': 'application/json', ...auth(token), ...opts.headers } });
const day = (n) => items[n - 1];
const refresh = (n) => DailyContent.findById(day(n)._id);
const post = (n, token = tokenA) => api(`/content/${day(n)._id}/retry/linkedin`, token, { method: 'POST' });
const resolve = (n, body, token = tokenA) => api(`/content/${day(n)._id}/resolve/linkedin`, token, { method: 'POST', body: JSON.stringify(body) });

async function connectLinkedin(code = 'good-code') {
  const { url } = await (await api('/integrations/linkedin/connect', tokenA)).json();
  const state = new URL(url).searchParams.get('state');
  return fetch(`${base}/integrations/linkedin/callback?code=${code}&state=${encodeURIComponent(state)}`, { redirect: 'manual' });
}
async function fill(n, text = TEXT, withImage = true) {
  const fd = new FormData();
  fd.append('text', text);
  if (withImage) fd.append('image', new Blob([JPG]), 'pic.jpg');
  const r = await fetch(`${base}/content/${day(n)._id}`, { method: 'PUT', headers: auth(tokenA), body: fd });
  assert.equal(r.status, 200);
}
const resetIntegration = () => Integration.updateOne({ userId: userA, provider: 'linkedin' }, {
  $set: { status: 'connected', expiresAt: new Date(Date.now() + 30 * 864e5), scopes: ['openid', 'profile', 'w_member_social'], accessToken: encrypt('li_token'), refreshToken: '' },
});

before(async () => {
  li = await startFakeLinkedin();
  Object.assign(process.env, {
    LINKEDIN_API_URL: li.url, LINKEDIN_OAUTH_URL: li.url, LINKEDIN_CLIENT_ID: 'lid', LINKEDIN_CLIENT_SECRET: 'lsecret',
    LINKEDIN_API_VERSION: '202606', TOKEN_ENCRYPTION_KEY: 'e'.repeat(64), SERVER_URL: 'http://api.test',
  });
  setStorage(new MemoryStorage());
  await mongoose.connect(env.mongoUri);
  await mongoose.connection.dropDatabase();
  await Promise.all([DailyContent.init(), Integration.init()]);
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
  const reg = async (email) => (await (await fetch(base + '/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'T', email, password: 'password123' }) })).json());
  const a = await reg('la@x.com'); tokenA = a.token; userA = a.user.id;
  tokenB = (await reg('lb@x.com')).token;
  const c = await (await api('/campaigns', tokenA, { method: 'POST', body: JSON.stringify({ name: 'GFG POTD', startDate: '2026-12-10', durationDays: 20 }) })).json();
  campaignId = c.campaign._id;
  items = (await (await api(`/campaigns/${campaignId}/content`, tokenA)).json()).items;
});
after(async () => {
  server.close(); li.close();
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});
beforeEach(() => { Object.assign(li, { injectInit: [], injectUpload: [], injectPost: [], initUploadUrl: null, postDelayMs: 0, expectVersion: '202606' }); });

// ---- OAuth ---------------------------------------------------------------------------
test('connect URL carries client id, scopes, callback and signed state', async () => {
  assert.equal((await fetch(base + '/integrations/linkedin/connect')).status, 401);
  const { url } = await (await api('/integrations/linkedin/connect', tokenA)).json();
  const u = new URL(url);
  assert.equal(u.origin + u.pathname, `${li.url}/oauth/v2/authorization`);
  assert.equal(u.searchParams.get('response_type'), 'code');
  assert.equal(u.searchParams.get('client_id'), 'lid');
  assert.equal(u.searchParams.get('scope'), 'openid profile w_member_social');
  assert.equal(u.searchParams.get('redirect_uri'), 'http://api.test/api/integrations/linkedin/callback');
  assert.equal(jwt.verify(u.searchParams.get('state'), env.jwtSecret).sub, userA);
});

test('callback stores encrypted token, expiry, scopes and the member id', async () => {
  const r = await connectLinkedin();
  assert.equal(r.status, 302);
  assert.match(r.headers.get('location'), /integrations\?linkedin=connected$/);
  const row = await Integration.findOne({ userId: userA, provider: 'linkedin' }).select('+accessToken +refreshToken');
  assert.equal(row.accountId, 'abc123');
  assert.equal(row.accountName, 'Sahil Dev');
  assert.deepEqual([...row.scopes], ['openid', 'profile', 'w_member_social']);
  assert.ok(!row.accessToken.includes('li_token'));
  assert.equal(decrypt(row.accessToken), 'li_token');
  const days = (row.expiresAt - Date.now()) / 864e5;
  assert.ok(days > 59 && days < 61, `expires in ${days} days`);
  assert.equal(row.refreshToken, '');
});

test('callback refuses forged states, missing posting permission, bad codes and denial', async () => {
  const before = await Integration.countDocuments();
  const cb = async (qs) => new URL((await fetch(`${base}/integrations/linkedin/callback?${qs}`, { redirect: 'manual' })).headers.get('location'));
  const wrong = jwt.sign({ sub: userA, provider: 'github', purpose: 'oauth' }, env.jwtSecret, { expiresIn: '5m' });
  const expired = jwt.sign({ sub: userA, provider: 'linkedin', purpose: 'oauth' }, env.jwtSecret, { expiresIn: -5 });
  for (const state of ['junk', wrong, expired]) assert.equal((await cb(`code=good-code&state=${encodeURIComponent(state)}`)).searchParams.get('linkedin'), 'error');
  const good = jwt.sign({ sub: userB(), provider: 'linkedin', purpose: 'oauth' }, env.jwtSecret, { expiresIn: '5m' });
  assert.match((await cb(`code=noscope-code&state=${good}`)).searchParams.get('reason'), /did not grant permission to post/);
  assert.match((await cb(`code=nope&state=${good}`)).searchParams.get('reason'), /grant is invalid/);
  assert.match((await cb('error=user_cancelled_authorize&error_description=The+user+cancelled')).searchParams.get('reason'), /cancelled/);
  assert.equal(await Integration.countDocuments(), before);
});
const userB = () => JSON.parse(Buffer.from(tokenB.split('.')[1], 'base64url')).id;

test('listing shows expiry, derives "needs reconnect" once expired, and is per user', async () => {
  let l = (await (await api('/integrations', tokenA)).json());
  let me = l.integrations.find((i) => i.provider === 'linkedin');
  assert.equal(me.status, 'connected');
  assert.ok(me.expiresAt && !('accessToken' in me));
  assert.equal(l.configured.linkedin, true);
  await Integration.updateOne({ userId: userA, provider: 'linkedin' }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
  me = (await (await api('/integrations', tokenA)).json()).integrations.find((i) => i.provider === 'linkedin');
  assert.equal(me.status, 'needs_reconnect');
  await resetIntegration();
  l = await (await api('/integrations', tokenB)).json();
  assert.equal(l.integrations.find((i) => i.provider === 'linkedin').status, 'not_connected');
});

// ---- posting -------------------------------------------------------------------------
test('posts text + image with the right API calls, then records URN, URL and log', async () => {
  await fill(1);
  const r = await post(1);
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.equal(body.result.status, 'published');

  assert.equal(li.posts.length, 1);
  const p = li.posts[0];
  assert.equal(p.author, 'urn:li:person:abc123');
  assert.equal(p.visibility, 'PUBLIC');
  assert.equal(p.lifecycleState, 'PUBLISHED');
  assert.match(p.content.media.id, /^urn:li:image:IMG/);
  assert.ok(p.commentary.includes('\\(hash map\\)') && p.commentary.includes('snake\\_case') && p.commentary.includes('\\[amortised\\]'));
  assert.ok(p.commentary.includes('{hashtag|\\#|DSA} {hashtag|\\#|Day1}'));
  assert.ok(li.images.get('IMG1').equals(JPG));                       // exact image bytes reached LinkedIn
  assert.ok(li.seenHeaders.every((h) => h.version === '202606' && h.restli === '2.0.0'));

  const d = body.item.linkedin;
  assert.equal(d.status, 'published');
  assert.equal(d.postId, 'urn:li:share:7001');
  assert.equal(d.postUrl, 'https://www.linkedin.com/feed/update/urn:li:share:7001/');
  assert.ok(d.publishedAt);
  assert.equal(body.item.github.status, 'pending');                    // GitHub untouched
  assert.equal(body.item.overallStatus, 'partial');
  const logs = await PublishLog.find({ contentId: day(1)._id });
  assert.deepEqual([logs.length, logs[0].platform, logs[0].status, logs[0].externalUrl], [1, 'linkedin', 'published', d.postUrl]);
});

test('an already posted day is refused and never posted twice', async () => {
  const n = li.postRequests;
  const r = await post(1);
  assert.equal(r.status, 409);
  assert.match((await r.json()).message, /already on LinkedIn/);
  assert.equal(li.postRequests, n);
});

test('three simultaneous clicks create exactly one post', async () => {
  await fill(2);
  li.postDelayMs = 150;
  const n = li.posts.length;
  const rs = await Promise.all([post(2), post(2), post(2)]);
  assert.deepEqual(rs.map((r) => r.status).sort(), [200, 409, 409]);
  assert.equal(li.posts.length, n + 1);
});

test('a definite rejection is failed; retry then posts once', async () => {
  await fill(3);
  li.injectPost = [{ status: 422, message: 'commentary too long' }];
  let body = await (await post(3)).json();
  assert.equal(body.result.status, 'failed');
  assert.match(body.item.linkedin.error, /422.*commentary too long/);
  assert.equal(body.item.overallStatus, 'failed');
  const n = li.posts.length;
  body = await (await post(3)).json();
  assert.equal(body.result.status, 'published');
  assert.equal(body.item.linkedin.retryCount, 1);
  assert.equal(li.posts.length, n + 1);
  const logs = await PublishLog.find({ contentId: day(3)._id }).sort({ createdAt: 1 });
  assert.deepEqual(logs.map((l) => [l.status, l.retryCount]), [['failed', 0], ['published', 1]]);
});

test('failures BEFORE the post request are plain failures that are safe to retry', async () => {
  await fill(4);
  const n = li.posts.length;
  li.injectInit = [{ status: 503 }];                    // 5xx, but no post could exist yet
  let body = await (await post(4)).json();
  assert.equal(body.result.status, 'failed');
  assert.match(body.item.linkedin.error, /safe to retry/);
  li.injectUpload = [{ status: 500 }];
  body = await (await post(4)).json();
  assert.equal(body.result.status, 'failed');
  assert.equal(li.posts.length, n);                     // nothing was posted
  body = await (await post(4)).json();
  assert.equal(body.result.status, 'published');
  assert.equal(li.posts.length, n + 1);
});

test('the member token is never sent to an upload address that is not LinkedIn', async () => {
  await fill(5);
  const uploads = li.uploads;
  li.initUploadUrl = 'https://evil.example.com/steal';
  const body = await (await post(5)).json();
  assert.equal(body.result.status, 'failed');
  assert.match(body.item.linkedin.error, /unexpected upload address/);
  assert.equal(li.uploads, uploads);
});

test('result unknown after the post request: uncertain, NOT retried, confirm as not posted then retry', async () => {
  await fill(6);
  li.injectPost = [{ status: 502 }];
  let body = await (await post(6)).json();
  assert.equal(body.result.status, 'uncertain');
  assert.match(body.item.linkedin.error, /will not be retried automatically/);

  const calls = { posts: li.postRequests, inits: li.inits };
  const blocked = await post(6);
  assert.equal(blocked.status, 409);
  assert.match((await blocked.json()).message, /unknown result/);
  assert.deepEqual({ posts: li.postRequests, inits: li.inits }, calls);   // nothing reached LinkedIn

  body = await (await resolve(6, { outcome: 'not_posted' })).json();
  assert.equal(body.result.status, 'failed');
  const n = li.posts.length;
  body = await (await post(6)).json();
  assert.equal(body.result.status, 'published');
  assert.equal(li.posts.length, n + 1);
});

test('dropped connection after LinkedIn created the post: confirm as posted, no second post', async () => {
  await fill(7);
  li.injectPost = [{ applyThenDrop: true }];
  const n = li.posts.length;
  let body = await (await post(7)).json();
  assert.equal(body.result.status, 'uncertain');
  assert.equal(li.posts.length, n + 1);                 // it really was created
  const url = 'https://www.linkedin.com/feed/update/urn:li:share:7999/';
  const r = await resolve(7, { outcome: 'posted', postUrl: url });
  body = await r.json();
  assert.equal(body.item.linkedin.status, 'published');
  assert.equal(body.item.linkedin.postUrl, url);
  assert.equal(body.item.linkedin.postId, 'urn:li:share:7999');
  assert.equal(li.posts.length, n + 1);                 // confirming sends nothing to LinkedIn
  assert.equal((await resolve(7, { outcome: 'posted' })).status, 409); // cannot be resolved twice
});

test('resolve validates its input and ownership', async () => {
  await fill(8);
  li.injectPost = [{ status: 500 }];
  await post(8);                                         // -> uncertain
  assert.equal((await resolve(8, { outcome: 'maybe' })).status, 422);
  assert.equal((await resolve(8, { outcome: 'posted', postUrl: 'https://evil.example.com/x' })).status, 422);
  assert.equal((await resolve(8, { outcome: 'posted', postUrl: 'http://www.linkedin.com/x' })).status, 422);
  assert.equal((await resolve(8, { outcome: 'not_posted' }, tokenB)).status, 404);
  assert.equal((await resolve(9, { outcome: 'posted' })).status, 409);       // day 9 was never uncertain
  assert.equal((await refresh(8)).linkedin.status, 'uncertain');            // still waiting
  await resolve(8, { outcome: 'not_posted' });
});

test('a crashed in-flight attempt becomes uncertain, never auto-retried; a fresh one is not stolen', async () => {
  await fill(9);
  await DailyContent.updateOne({ _id: day(9)._id }, { $set: { 'linkedin.status': 'publishing', 'linkedin.claimedAt': new Date() } });
  assert.match((await (await post(9)).json()).message, /already in progress/);
  await DailyContent.updateOne({ _id: day(9)._id }, { $set: { 'linkedin.claimedAt': new Date(Date.now() - 10 * 60e3) } });
  const n = li.postRequests;
  const r = await post(9);
  assert.equal(r.status, 409);
  assert.equal((await refresh(9)).linkedin.status, 'uncertain');
  assert.equal(li.postRequests, n);
  await resolve(9, { outcome: 'not_posted' });
});

test('401 from LinkedIn flags the account for reconnection; reconnecting restores posting', async () => {
  await fill(10);
  li.tokens.delete('li_token');
  const body = await (await post(10)).json();
  assert.equal(body.result.status, 'failed');
  assert.match(body.item.linkedin.error, /Reconnect LinkedIn/);
  assert.equal((await Integration.findOne({ userId: userA, provider: 'linkedin' })).status, 'needs_reconnect');
  const blocked = await post(10);
  assert.equal(blocked.status, 409);
  li.tokens.add('li_token');
  assert.match((await connectLinkedin()).headers.get('location'), /linkedin=connected/);
  assert.equal((await (await post(10)).json()).result.status, 'published');
});

test('a retired API version gives an actionable message and a safe failure', async () => {
  await fill(11);
  li.expectVersion = '209912';
  const body = await (await post(11)).json();
  assert.equal(body.result.status, 'failed');
  assert.match(body.item.linkedin.error, /LINKEDIN_API_VERSION/);
});

test('nothing is sent when preconditions are not met', async () => {
  const n = { i: li.inits, p: li.postRequests };
  assert.equal((await post(12)).status, 422);                                   // no text, no image
  await DailyContent.updateOne({ _id: day(12)._id }, { $set: { 'linkedin.text': 'hello' } });
  const r = await post(12);
  assert.equal(r.status, 422);
  assert.match((await r.json()).message, /no image/);
  assert.equal((await post(12, tokenB)).status, 404);                           // someone else's day
  await fill(12);
  await Integration.updateOne({ userId: userA, provider: 'linkedin' }, { $set: { scopes: ['openid', 'profile'] } });
  assert.match((await (await post(12)).json()).message, /did not grant permission to post/);
  await resetIntegration();
  assert.deepEqual({ i: li.inits, p: li.postRequests }, { i: n.i, p: n.p });
  assert.equal((await refresh(12)).linkedin.status, 'pending');
});

test('not connected gives 409', async () => {
  const c = await (await api('/campaigns', tokenB, { method: 'POST', body: JSON.stringify({ name: 'B', startDate: '2026-12-10', durationDays: 1 }) })).json();
  const it = (await (await api(`/campaigns/${c.campaign._id}/content`, tokenB)).json()).items[0];
  const fd = new FormData(); fd.append('text', 'hi'); fd.append('image', new Blob([JPG]), 'a.jpg');
  await fetch(`${base}/content/${it._id}`, { method: 'PUT', headers: auth(tokenB), body: fd });
  const r = await api(`/content/${it._id}/retry/linkedin`, tokenB, { method: 'POST' });
  assert.equal(r.status, 409);
  assert.match((await r.json()).message, /Connect your LinkedIn/);
});

test('an expired token without a refresh token requires reconnecting', async () => {
  await fill(13);
  await Integration.updateOne({ userId: userA, provider: 'linkedin' }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
  const n = li.inits;
  const r = await post(13);
  assert.equal(r.status, 409);
  assert.match((await r.json()).message, /expired/);
  assert.equal((await Integration.findOne({ userId: userA, provider: 'linkedin' })).status, 'needs_reconnect');
  assert.equal(li.inits, n);
  await resetIntegration();
});

test('an expiring token is refreshed first when LinkedIn issued a refresh token', async () => {
  await fill(14);
  await Integration.updateOne({ userId: userA, provider: 'linkedin' }, { $set: { expiresAt: new Date(Date.now() + 60e3), refreshToken: encrypt('li_refresh'), accessToken: encrypt('li_short') } });
  const calls = li.refreshCalls;
  const body = await (await post(14)).json();
  assert.equal(body.result.status, 'published');
  assert.equal(li.refreshCalls, calls + 1);
  const row = await Integration.findOne({ userId: userA, provider: 'linkedin' }).select('+accessToken +refreshToken');
  assert.equal(decrypt(row.accessToken), 'li_token2');
  assert.equal(decrypt(row.refreshToken), 'li_refresh2');
  assert.ok(row.expiresAt - Date.now() > 50 * 864e5);
  await resetIntegration();
});

test('a failed refresh falls back to "reconnect"', async () => {
  await fill(15);
  await Integration.updateOne({ userId: userA, provider: 'linkedin' }, { $set: { expiresAt: new Date(Date.now() + 60e3), refreshToken: encrypt('revoked') } });
  assert.equal((await post(15)).status, 409);
  assert.equal((await Integration.findOne({ userId: userA, provider: 'linkedin' })).status, 'needs_reconnect');
  await resetIntegration();
});

test('disconnect removes the connection and revokes the token', async () => {
  assert.equal((await api('/integrations/linkedin', tokenB, { method: 'DELETE' })).status, 404);
  const n = li.revokeCalls;
  assert.equal((await api('/integrations/linkedin', tokenA, { method: 'DELETE' })).status, 200);
  assert.equal(li.revokeCalls, n + 1);
  assert.equal(await Integration.countDocuments({ userId: userA, provider: 'linkedin' }), 0);
});
