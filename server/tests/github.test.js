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
import { decrypt } from '../utils/crypto.js';
import { startFakeGithub, TOKEN } from './helpers/fakeGithub.js';

const PDF = Buffer.from('%PDF-1.4\nhello world\n%%EOF\n');
const PDF2 = Buffer.from('%PDF-1.4\ndifferent content\n%%EOF\n');

class MemoryStorage {
  constructor() { this.files = new Map(); }
  async upload(p, b) { this.files.set(p, b); return `https://files.test/${p}`; }
  async remove(ps) { ps.forEach((p) => this.files.delete(p)); }
  async download(p) { if (!this.files.has(p)) throw new Error('missing'); return this.files.get(p); }
}

let gh, server, base, tokenA, tokenB, userA, campaignId, items;
const auth = (t) => ({ Authorization: `Bearer ${t}` });
const api = (path, token, opts = {}) => fetch(base + path, { ...opts, headers: { 'Content-Type': 'application/json', ...auth(token), ...opts.headers } });
const day = (n) => items[n - 1];
const refresh = async (n) => DailyContent.findById(day(n)._id);
const publish = (n, token = tokenA) => api(`/content/${day(n)._id}/retry/github`, token, { method: 'POST' });

async function connectGithub(token = tokenA) {
  const { url } = await (await api('/integrations/github/connect', token)).json();
  const state = new URL(url).searchParams.get('state');
  return fetch(`${base}/integrations/github/callback?code=good-code&state=${encodeURIComponent(state)}`, { redirect: 'manual' });
}
async function addPdf(n, buf = PDF, name = 'solution.pdf') {
  const fd = new FormData();
  fd.append('pdf', new Blob([buf]), name);
  const r = await fetch(`${base}/content/${day(n)._id}`, { method: 'PUT', headers: auth(tokenA), body: fd });
  assert.equal(r.status, 200);
}

before(async () => {
  gh = await startFakeGithub();
  Object.assign(process.env, {
    GITHUB_API_URL: gh.url, GITHUB_OAUTH_URL: gh.url, GITHUB_CLIENT_ID: 'cid', GITHUB_CLIENT_SECRET: 'csecret',
    TOKEN_ENCRYPTION_KEY: 'c'.repeat(64), SERVER_URL: 'http://api.test',
  });
  setStorage(new MemoryStorage());
  await mongoose.connect(env.mongoUri);
  await mongoose.connection.dropDatabase();
  await Promise.all([DailyContent.init(), Integration.init()]);
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
  const reg = async (email) => (await (await fetch(base + '/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'T', email, password: 'password123' }) })).json());
  const a = await reg('ga@x.com'); tokenA = a.token; userA = a.user.id;
  tokenB = (await reg('gb@x.com')).token;
  const c = await (await api('/campaigns', tokenA, { method: 'POST', body: JSON.stringify({ name: 'GFG POTD', startDate: '2026-12-10', durationDays: 14, github: { repo: 'sahil-dev/GFG-POTD', branch: 'main', folder: 'GFG-POTD' } }) })).json();
  campaignId = c.campaign._id;
  items = (await (await api(`/campaigns/${campaignId}/content`, tokenA)).json()).items;
});
after(async () => {
  server.close(); gh.close();
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});
beforeEach(() => { gh.injectPut = []; gh.putDelayMs = 0; gh.revoked = false; });

// ---- OAuth ---------------------------------------------------------------------------
test('connect returns a GitHub URL with client id, scope, callback and signed state', async () => {
  assert.equal((await fetch(base + '/integrations/github/connect')).status, 401);
  const { url } = await (await api('/integrations/github/connect', tokenA)).json();
  const u = new URL(url);
  assert.equal(u.origin + u.pathname, `${gh.url}/login/oauth/authorize`);
  assert.equal(u.searchParams.get('client_id'), 'cid');
  assert.equal(u.searchParams.get('scope'), 'repo');
  assert.equal(u.searchParams.get('redirect_uri'), 'http://api.test/api/integrations/github/callback');
  const state = jwt.verify(u.searchParams.get('state'), env.jwtSecret);
  assert.equal(state.sub, userA);
});

test('callback stores the token encrypted and redirects to the app', async () => {
  const r = await connectGithub();
  assert.equal(r.status, 302);
  assert.match(r.headers.get('location'), /\/integrations\?github=connected$/);
  const row = await Integration.findOne({ userId: userA, provider: 'github' }).select('+accessToken');
  assert.equal(row.accountName, 'sahil-dev');
  assert.equal(row.status, 'connected');
  assert.notEqual(row.accessToken, TOKEN);
  assert.ok(!row.accessToken.includes(TOKEN));
  assert.equal(decrypt(row.accessToken), TOKEN);
});

test('callback rejects forged, expired, wrong-purpose states, bad codes and denial', async () => {
  const before = await Integration.countDocuments();
  const cb = async (qs) => (await fetch(`${base}/integrations/github/callback?${qs}`, { redirect: 'manual' })).headers.get('location');
  const expired = jwt.sign({ sub: userA, provider: 'github', purpose: 'oauth' }, env.jwtSecret, { expiresIn: -10 });
  const loginJwt = jwt.sign({ id: userA }, env.jwtSecret); // a normal auth token must not work as state
  const otherSecret = jwt.sign({ sub: userA, provider: 'github', purpose: 'oauth' }, 'x'.repeat(40));
  for (const state of ['nonsense', expired, loginJwt, otherSecret]) {
    assert.match(await cb(`code=good-code&state=${encodeURIComponent(state)}`), /github=error/, state.slice(0, 12));
  }
  const good = jwt.sign({ sub: userA, provider: 'github', purpose: 'oauth' }, env.jwtSecret, { expiresIn: '5m' });
  const reason = async (qs) => new URL(await cb(qs)).searchParams.get('reason');
  assert.match(await reason(`code=wrong&state=${good}`), /code passed is incorrect/);
  assert.match(await reason('error=access_denied'), /cancelled or denied/);
  assert.equal(await Integration.countDocuments(), before);
});

test('integrations list hides tokens and is per user', async () => {
  const r = await (await api('/integrations', tokenA)).json();
  const g = r.integrations.find((i) => i.provider === 'github');
  assert.equal(g.status, 'connected');
  assert.equal(g.accountName, 'sahil-dev');
  assert.ok(!JSON.stringify(r).includes(TOKEN) && !('accessToken' in g));
  assert.equal(r.integrations.find((i) => i.provider === 'linkedin').status, 'not_connected');
  assert.equal(r.configured.github, true);
  const other = await (await api('/integrations', tokenB)).json();
  assert.equal(other.integrations.find((i) => i.provider === 'github').status, 'not_connected');
});

test('repos only include ones you can push to; branches load; unknown repo is a 404', async () => {
  const { repos } = await (await api('/integrations/github/repos', tokenA)).json();
  assert.deepEqual(repos.map((r) => r.fullName), ['sahil-dev/GFG-POTD', 'sahil-dev/private-notes']);
  assert.equal(repos[1].defaultBranch, 'trunk');
  const { branches } = await (await api('/integrations/github/repos/sahil-dev/GFG-POTD/branches', tokenA)).json();
  assert.deepEqual(branches, ['main', 'dev']);
  assert.equal((await api('/integrations/github/repos/sahil-dev/nope/branches', tokenA)).status, 404);
  assert.equal((await api('/integrations/github/repos', tokenB)).status, 409); // not connected
});

// ---- publishing ----------------------------------------------------------------------
test('uploads the PDF to the right path and records commit, URL, log', async () => {
  await addPdf(1);
  const r = await publish(1);
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.equal(body.result.status, 'published');
  const f = gh.get('sahil-dev', 'GFG-POTD', 'main', 'GFG-POTD/Day-01/solution.pdf');
  assert.ok(f && f.content.equals(PDF));
  const d = body.item.github;
  assert.equal(d.status, 'published');
  assert.equal(d.filePath, 'GFG-POTD/Day-01/solution.pdf');
  assert.match(d.commitSha, /^c+1$/);
  assert.equal(d.fileUrl, 'https://github.com/sahil-dev/GFG-POTD/blob/main/GFG-POTD/Day-01/solution.pdf');
  assert.ok(d.publishedAt);
  assert.equal(body.item.linkedin.status, 'pending');   // LinkedIn untouched
  assert.equal(body.item.overallStatus, 'partial');
  const logs = await PublishLog.find({ contentId: day(1)._id });
  assert.equal(logs.length, 1);
  assert.deepEqual([logs[0].platform, logs[0].status, logs[0].externalUrl], ['github', 'published', d.fileUrl]);
});

test('an already published day is refused and never uploaded twice', async () => {
  const puts = gh.puts;
  const r = await publish(1);
  assert.equal(r.status, 409);
  assert.match((await r.json()).message, /already on GitHub/);
  assert.equal(gh.puts, puts);
});

test('double-clicking publishes once', async () => {
  await addPdf(2);
  gh.putDelayMs = 150;
  const puts = gh.puts;
  const results = await Promise.all([publish(2), publish(2), publish(2)]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409, 409]);
  assert.equal(gh.puts, puts + 1);
  assert.equal((await refresh(2)).github.status, 'published');
});

test('updates an existing different file using its SHA', async () => {
  await addPdf(3);
  gh.seed('sahil-dev', 'GFG-POTD', 'main', 'GFG-POTD/Day-03/solution.pdf', PDF2);
  const body = await (await publish(3)).json();
  assert.equal(body.result.status, 'published');
  assert.match(body.result.message, /Updated/);
  assert.ok(gh.get('sahil-dev', 'GFG-POTD', 'main', 'GFG-POTD/Day-03/solution.pdf').content.equals(PDF));
});

test('an identical file already on GitHub is confirmed without a new commit', async () => {
  await addPdf(4);
  gh.seed('sahil-dev', 'GFG-POTD', 'main', 'GFG-POTD/Day-04/solution.pdf', PDF);
  const puts = gh.puts;
  const body = await (await publish(4)).json();
  assert.equal(body.result.status, 'published');
  assert.match(body.result.message, /no new commit/);
  assert.equal(gh.puts, puts);
  assert.equal(body.item.github.commitSha, 'e'.repeat(40));
});

test('a definite failure is recorded as failed, then retry succeeds with one commit', async () => {
  await addPdf(5);
  gh.injectPut = [{ status: 404, message: 'Not Found' }];
  let body = await (await publish(5)).json();
  assert.equal(body.result.status, 'failed');
  assert.match(body.item.github.error, /404/);
  assert.equal(body.item.github.retryCount, 0);
  assert.equal(body.item.overallStatus, 'failed');
  const commits = gh.commits;
  body = await (await publish(5)).json();
  assert.equal(body.result.status, 'published');
  assert.equal(body.item.github.retryCount, 1);
  assert.equal(body.item.github.error, '');
  assert.equal(gh.commits, commits + 1);
  const logs = await PublishLog.find({ contentId: day(5)._id }).sort({ createdAt: 1 });
  assert.deepEqual(logs.map((l) => [l.status, l.retryCount]), [['failed', 0], ['published', 1]]);
});

test('missing branch fails cleanly with GitHub\'s message', async () => {
  await addPdf(6);
  await api(`/campaigns/${campaignId}`, tokenA, { method: 'PUT', body: JSON.stringify({ github: { branch: 'ghost' } }) });
  const body = await (await publish(6)).json();
  assert.equal(body.result.status, 'failed');
  assert.match(body.item.github.error, /Branch ghost not found/);
  await api(`/campaigns/${campaignId}`, tokenA, { method: 'PUT', body: JSON.stringify({ github: { branch: 'main' } }) });
});

test('connection dropped AFTER GitHub applied the file: uncertain, then retry confirms without a duplicate', async () => {
  await addPdf(7);
  gh.injectPut = [{ applyThenDrop: true }];
  const commits = gh.commits;
  let body = await (await publish(7)).json();
  assert.equal(body.result.status, 'uncertain');
  assert.equal(body.item.github.status, 'uncertain');
  assert.match(body.item.github.error, /may or may not/);
  assert.equal(gh.commits, commits + 1); // GitHub did apply it
  const puts = gh.puts;
  body = await (await publish(7)).json();
  assert.equal(body.result.status, 'published');
  assert.match(body.result.message, /no new commit/);
  assert.equal(gh.puts, puts);           // retry made no second write
  assert.equal(gh.commits, commits + 1);
  assert.match(body.item.github.commitSha, /^c+\d$/);
});

test('a 5xx that did not apply is uncertain and the retry uploads once', async () => {
  await addPdf(8);
  gh.injectPut = [{ status: 502, message: 'Bad Gateway' }];
  let body = await (await publish(8)).json();
  assert.equal(body.result.status, 'uncertain');
  const commits = gh.commits;
  body = await (await publish(8)).json();
  assert.equal(body.result.status, 'published');
  assert.equal(gh.commits, commits + 1);
});

test('nothing is attempted when preconditions are not met', async () => {
  const puts = gh.puts;
  // no PDF on this day
  let r = await publish(9);
  assert.equal(r.status, 422);
  assert.match((await r.json()).message, /no PDF/);
  // another user's content
  assert.equal((await publish(9, tokenB)).status, 404);
  // campaign without a repository
  const c2 = await (await api('/campaigns', tokenA, { method: 'POST', body: JSON.stringify({ name: 'NoRepo', startDate: '2026-12-10', durationDays: 2 }) })).json();
  const i2 = (await (await api(`/campaigns/${c2.campaign._id}/content`, tokenA)).json()).items;
  const fd = new FormData(); fd.append('pdf', new Blob([PDF]), 'a.pdf');
  await fetch(`${base}/content/${i2[0]._id}`, { method: 'PUT', headers: auth(tokenA), body: fd });
  r = await api(`/content/${i2[0]._id}/retry/github`, tokenA, { method: 'POST' });
  assert.equal(r.status, 422);
  assert.match((await r.json()).message, /repository and branch/);
  assert.equal(gh.puts, puts);
  assert.equal((await refresh(9)).github.status, 'pending');
});

test('not connected gives 409', async () => {
  // user B owns a campaign + pdf but never connected GitHub
  const c = await (await api('/campaigns', tokenB, { method: 'POST', body: JSON.stringify({ name: 'B', startDate: '2026-12-10', durationDays: 1, github: { repo: 'b/b', branch: 'main' } }) })).json();
  const it = (await (await api(`/campaigns/${c.campaign._id}/content`, tokenB)).json()).items[0];
  const fd = new FormData(); fd.append('pdf', new Blob([PDF]), 'a.pdf');
  await fetch(`${base}/content/${it._id}`, { method: 'PUT', headers: auth(tokenB), body: fd });
  const r = await api(`/content/${it._id}/retry/github`, tokenB, { method: 'POST' });
  assert.equal(r.status, 409);
  assert.match((await r.json()).message, /Connect your GitHub/);
});

test('a stale in-flight claim can be recovered, a fresh one cannot be stolen', async () => {
  await addPdf(10);
  await DailyContent.updateOne({ _id: day(10)._id }, { $set: { 'github.status': 'publishing', 'github.claimedAt': new Date() } });
  assert.equal((await publish(10)).status, 409);
  await DailyContent.updateOne({ _id: day(10)._id }, { $set: { 'github.claimedAt': new Date(Date.now() - 10 * 60 * 1000) } });
  const body = await (await publish(10)).json();
  assert.equal(body.result.status, 'published');
  assert.equal(body.item.github.retryCount, 1);
});

test('a revoked token marks the account for reconnection; reconnecting restores it', async () => {
  await addPdf(11);
  gh.revoked = true;
  const body = await (await publish(11)).json();
  assert.equal(body.result.status, 'failed');
  assert.match(body.item.github.error, /Reconnect GitHub/);
  const row = await Integration.findOne({ userId: userA, provider: 'github' });
  assert.equal(row.status, 'needs_reconnect');
  const r = await publish(11);
  assert.equal(r.status, 409);
  assert.match((await r.json()).message, /Connect your GitHub/);
  gh.revoked = false;
  assert.match((await connectGithub()).headers.get('location'), /github=connected/);
  assert.equal((await Integration.findOne({ userId: userA, provider: 'github' })).status, 'connected');
  assert.equal((await (await publish(11)).json()).result.status, 'published');
});

test('disconnect removes the connection and revokes the token', async () => {
  assert.equal((await api('/integrations/github', tokenB, { method: 'DELETE' })).status, 404);
  assert.equal((await api('/integrations/gitlab', tokenA, { method: 'DELETE' })).status, 422);
  const calls = gh.tokenRevokeCalls;
  assert.equal((await api('/integrations/github', tokenA, { method: 'DELETE' })).status, 200);
  assert.equal(gh.tokenRevokeCalls, calls + 1);
  assert.equal(await Integration.countDocuments({ userId: userA }), 0);
  assert.equal((await api('/integrations/github/repos', tokenA)).status, 409);
});
