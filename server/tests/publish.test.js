import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { env } from '../config/env.js';
import app from '../app.js';
import DailyContent from '../models/DailyContent.js';
import Integration from '../models/Integration.js';
import PublishLog from '../models/PublishLog.js';
import IdempotencyKey from '../models/IdempotencyKey.js';
import { setStorage } from '../services/storage.js';
import { startFakeGithub } from './helpers/fakeGithub.js';
import { startFakeLinkedin } from './helpers/fakeLinkedin.js';

const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 3), Buffer.from([0xff, 0xd9])]);
const PDF = Buffer.from('%PDF-1.4\none click\n%%EOF\n');
const pad = (n) => String(n).padStart(2, '0');

class MemoryStorage {
  constructor() { this.files = new Map(); }
  async upload(p, b) { this.files.set(p, b); return `https://files.test/${p}`; }
  async remove(ps) { ps.forEach((p) => this.files.delete(p)); }
  async download(p) { return this.files.get(p); }
}

let gh, li, server, base, tokenA, tokenB, campaignId, items, bareCampaign, bareItems;
const auth = (t) => ({ Authorization: `Bearer ${t}` });
const api = (path, token, opts = {}) => fetch(base + path, { ...opts, headers: { 'Content-Type': 'application/json', ...auth(token), ...opts.headers } });
const day = (n) => items[n - 1];
const rec = (n) => DailyContent.findById(day(n)._id);
const publish = (n, { token = tokenA, body = { confirm: true }, key } = {}) =>
  api(`/content/${day(n)._id}/publish`, token, { method: 'POST', body: JSON.stringify(body), headers: key ? { 'Idempotency-Key': key } : {} });
const sent = () => ({ posts: li.postRequests, puts: gh.puts, inits: li.inits });

async function fill(item, { text = `Day post (with parens) #DSA`, image = true, pdf = true, token = tokenA } = {}) {
  const fd = new FormData();
  if (text !== null) fd.append('text', text);
  if (image) fd.append('image', new Blob([JPG]), 'pic.jpg');
  if (pdf) fd.append('pdf', new Blob([PDF]), 'solution.pdf');
  assert.equal((await fetch(`${base}/content/${item._id}`, { method: 'PUT', headers: auth(token), body: fd })).status, 200);
}
const ready = async (n) => fill(day(n));
async function connect(provider, token = tokenA) {
  const { url } = await (await api(`/integrations/${provider}/connect`, token)).json();
  const state = new URL(url).searchParams.get('state');
  const r = await fetch(`${base}/integrations/${provider}/callback?code=good-code&state=${encodeURIComponent(state)}`, { redirect: 'manual' });
  assert.match(r.headers.get('location'), /connected/);
}

before(async () => {
  gh = await startFakeGithub();
  li = await startFakeLinkedin();
  Object.assign(process.env, {
    GITHUB_API_URL: gh.url, GITHUB_OAUTH_URL: gh.url, GITHUB_CLIENT_ID: 'cid', GITHUB_CLIENT_SECRET: 'csecret',
    LINKEDIN_API_URL: li.url, LINKEDIN_OAUTH_URL: li.url, LINKEDIN_CLIENT_ID: 'lid', LINKEDIN_CLIENT_SECRET: 'lsecret', LINKEDIN_API_VERSION: '202606',
    TOKEN_ENCRYPTION_KEY: 'f'.repeat(64), SERVER_URL: 'http://api.test',
  });
  setStorage(new MemoryStorage());
  await mongoose.connect(env.mongoUri);
  await mongoose.connection.dropDatabase();
  await Promise.all([DailyContent.init(), Integration.init(), IdempotencyKey.init(), PublishLog.init()]);
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
  const reg = async (email) => (await (await fetch(base + '/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'T', email, password: 'password123' }) })).json()).token;
  tokenA = await reg('pa@x.com'); tokenB = await reg('pb@x.com');
  await connect('github'); await connect('linkedin');
  const mk = async (name, extra = {}) => (await (await api('/campaigns', tokenA, { method: 'POST', body: JSON.stringify({ name, startDate: '2026-12-10', ...extra }) })).json()).campaign._id;
  campaignId = await mk('GFG POTD', { durationDays: 24, github: { repo: 'sahil-dev/GFG-POTD', branch: 'main', folder: 'GFG-POTD' } });
  bareCampaign = await mk('No Repo', { durationDays: 2 });
  items = (await (await api(`/campaigns/${campaignId}/content`, tokenA)).json()).items;
  bareItems = (await (await api(`/campaigns/${bareCampaign}/content`, tokenA)).json()).items;
});
after(async () => {
  server.close(); gh.close(); li.close();
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});
beforeEach(() => { gh.injectPut = []; gh.putDelayMs = 0; li.injectInit = []; li.injectUpload = []; li.injectPost = []; li.postDelayMs = 0; });

// ---- the one click -------------------------------------------------------------------
test('publishing needs explicit confirmation; nothing is sent without it', async () => {
  await ready(1);
  const before = sent();
  for (const body of [undefined, {}, { confirm: false }, { confirm: 'true' }]) {
    const r = await api(`/content/${day(1)._id}/publish`, tokenA, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) });
    assert.equal(r.status, 422);
  }
  assert.deepEqual(sent(), before);
  assert.equal((await rec(1)).overallStatus, 'pending');
});

test('one click publishes to LinkedIn and GitHub and records everything', async () => {
  const r = await publish(1);
  assert.equal(r.status, 200);
  const b = await r.json();
  assert.equal(b.results.linkedin.status, 'published');
  assert.equal(b.results.github.status, 'published');
  assert.equal(b.overallStatus, 'published');
  assert.match(b.item.linkedin.postUrl, /linkedin\.com\/feed\/update\/urn:li:share:/);
  assert.equal(b.item.github.filePath, 'GFG-POTD/Day-01/solution.pdf');
  assert.ok(gh.get('sahil-dev', 'GFG-POTD', 'main', 'GFG-POTD/Day-01/solution.pdf').content.equals(PDF));
  const logs = await PublishLog.find({ contentId: day(1)._id });
  assert.deepEqual(logs.map((l) => l.platform).sort(), ['github', 'linkedin']);
  assert.ok(logs.every((l) => l.status === 'published' && l.externalUrl));
});

test('LinkedIn succeeds, GitHub fails: both shown, then ONLY GitHub is retried', async () => {
  await ready(2);
  gh.injectPut = [{ status: 404, message: 'Not Found' }];
  const b = await (await publish(2)).json();
  assert.equal(b.results.linkedin.status, 'published');
  assert.equal(b.results.github.status, 'failed');
  assert.equal(b.overallStatus, 'partial');
  const posts = li.posts.length;

  const r = await (await api(`/content/${day(2)._id}/retry/github`, tokenA, { method: 'POST' })).json();
  assert.equal(r.result.status, 'published');
  assert.equal(li.posts.length, posts);                          // no duplicate LinkedIn post
  assert.equal((await rec(2)).overallStatus, 'published');
});

test('publishing again after a partial result skips the finished platform and retries the other', async () => {
  await ready(3);
  li.injectPost = [{ status: 422, message: 'rejected' }];
  let b = await (await publish(3)).json();
  assert.deepEqual([b.results.linkedin.status, b.results.github.status, b.overallStatus], ['failed', 'published', 'partial']);
  const before = sent();
  b = await (await publish(3)).json();
  assert.deepEqual([b.results.linkedin.status, b.results.github.status, b.overallStatus], ['published', 'skipped', 'published']);
  assert.equal(sent().puts, before.puts);                         // GitHub not touched again
  assert.equal(li.posts.filter((p) => p.commentary.includes('parens')).length >= 1, true);
});

test('both platforms can fail independently', async () => {
  await ready(4);
  li.injectPost = [{ status: 422 }];
  gh.injectPut = [{ status: 403, message: 'forbidden' }];
  const b = await (await publish(4)).json();
  assert.deepEqual([b.results.linkedin.status, b.results.github.status, b.overallStatus], ['failed', 'failed', 'failed']);
  const again = await (await publish(4)).json();
  assert.deepEqual([again.results.linkedin.status, again.results.github.status, again.overallStatus], ['published', 'published', 'published']);
  assert.equal((await rec(4)).linkedin.retryCount, 1);
});

test('an uncertain LinkedIn post is never retried by the one click; GitHub still completes', async () => {
  await ready(5);
  li.injectPost = [{ status: 502 }];
  let b = await (await publish(5)).json();
  assert.deepEqual([b.results.linkedin.status, b.results.github.status], ['uncertain', 'published']);
  const before = sent();
  b = await (await publish(5)).json();
  assert.equal(b.results.linkedin.status, 'blocked');
  assert.match(b.results.linkedin.message, /confirm whether the post is there/);
  assert.equal(b.results.github.status, 'skipped');
  assert.deepEqual(sent(), before);                               // nothing at all reached either platform
  assert.equal(b.overallStatus, 'partial');
  const r = await api(`/content/${day(5)._id}/resolve/linkedin`, tokenA, { method: 'POST', body: JSON.stringify({ outcome: 'posted' }) });
  assert.equal((await r.json()).item.overallStatus, 'published');
});

test('a platform that cannot run is reported, and the other still publishes', async () => {
  // campaign without a repository: GitHub is blocked, LinkedIn is fine
  await fill(bareItems[0]);
  const b = await (await api(`/content/${bareItems[0]._id}/publish`, tokenA, { method: 'POST', body: JSON.stringify({ confirm: true }) })).json();
  assert.equal(b.results.linkedin.status, 'published');
  assert.equal(b.results.github.status, 'not_attempted');
  assert.match(b.results.github.message, /Repository and branch/);
  assert.equal(b.overallStatus, 'partial');
});

test('a fully published day is skipped on both platforms with no external calls', async () => {
  const before = sent();
  const b = await (await publish(1)).json();
  assert.deepEqual([b.results.linkedin.status, b.results.github.status], ['skipped', 'skipped']);
  assert.deepEqual(sent(), before);
});

test('preconditions: unknown day 404, other user 404, nothing to publish is reported not thrown', async () => {
  assert.equal((await publish(1, { token: tokenB })).status, 404);
  assert.equal((await api(`/content/${new mongoose.Types.ObjectId()}/publish`, tokenA, { method: 'POST', body: JSON.stringify({ confirm: true }) })).status, 404);
  const before = sent();
  const b = await (await publish(6)).json();                      // day 6 has no content at all
  assert.deepEqual([b.results.linkedin.status, b.results.github.status], ['not_attempted', 'not_attempted']);
  assert.deepEqual(sent(), before);
});

// ---- idempotency and concurrency -----------------------------------------------------
test('retrying with the same Idempotency-Key replays the first answer and sends nothing', async () => {
  await ready(7);
  const key = 'key-day-7-first-click';
  const first = await publish(7, { key });
  const body1 = await first.json();
  assert.equal(first.headers.get('idempotent-replay'), null);
  const before = sent();
  const again = await publish(7, { key });
  assert.equal(again.headers.get('idempotent-replay'), 'true');
  assert.deepEqual(await again.json(), body1);
  assert.deepEqual(sent(), before);
  assert.equal((await publish(8, { key })).status, 422);          // same key, different day
  assert.equal((await publish(7, { key: 'short' })).status, 422); // malformed key
});

test('two simultaneous requests with the SAME key: one runs, the other is told to wait', async () => {
  await ready(8);
  li.postDelayMs = 200;
  const before = { posts: li.posts.length, files: gh.files.size };
  const rs = await Promise.all([publish(8, { key: 'same-key-concurrent-8' }), publish(8, { key: 'same-key-concurrent-8' })]);
  assert.deepEqual(rs.map((r) => r.status).sort(), [200, 409]);
  assert.equal(li.posts.length, before.posts + 1);
  assert.equal(gh.files.size, before.files + 1);
});

test('simultaneous requests with DIFFERENT keys still publish each platform once', async () => {
  await ready(9);
  li.postDelayMs = 150; gh.putDelayMs = 150;
  const before = { posts: li.posts.length, files: gh.files.size };
  await Promise.all([publish(9, { key: 'concurrent-key-9-aaa' }), publish(9, { key: 'concurrent-key-9-bbb' }), publish(9)]);
  assert.equal(li.posts.length, before.posts + 1);
  assert.equal(gh.files.size, before.files + 1);
  assert.equal((await rec(9)).overallStatus, 'published');
});

test('a key older than 24 hours no longer replays', async () => {
  await ready(18);
  const key = 'old-key-for-day-18-xx';
  await publish(18, { key });
  await IdempotencyKey.updateOne({ key }, { $set: { createdAt: new Date(Date.now() - 25 * 3600e3) } });
  const r = await publish(18, { key });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('idempotent-replay'), null);        // treated as a new request, not a replay
  assert.deepEqual([(await r.json()).results.linkedin.status], ['skipped']); // and the platforms' own checks still prevent a re-send
});

test('a key is released when nothing was attempted, so it can be used again', async () => {
  const key = 'key-for-missing-day-1';
  const missing = new mongoose.Types.ObjectId();
  assert.equal((await api(`/content/${missing}/publish`, tokenA, { method: 'POST', body: JSON.stringify({ confirm: true }), headers: { 'Idempotency-Key': key } })).status, 404);
  assert.equal(await IdempotencyKey.countDocuments({ key }), 0);
});

test('publishing many days at once leaves every day correctly "published" (no stale overall status)', async () => {
  const days = [10, 11, 12, 13, 14, 15];
  for (const n of days) await ready(n);
  li.postDelayMs = 40; gh.putDelayMs = 40;
  const before = { posts: li.posts.length, files: gh.files.size };
  await Promise.all(days.map((n) => publish(n)));
  assert.equal(li.posts.length, before.posts + days.length);
  assert.equal(gh.files.size, before.files + days.length);
  for (const n of days) {
    const d = await rec(n);
    assert.deepEqual([d.linkedin.status, d.github.status, d.overallStatus], ['published', 'published', 'published'], `day ${n}`);
  }
});

// ---- status / readiness --------------------------------------------------------------
test('status reports a per-platform checklist before publishing', async () => {
  const empty = await (await api(`/content/${day(16)._id}/status`, tokenA)).json();
  assert.equal(empty.readiness.linkedin.action, 'blocked');
  assert.match(empty.readiness.linkedin.message, /Post text: Missing/);
  assert.equal(empty.readiness.github.action, 'blocked');
  assert.match(empty.readiness.github.message, /PDF: Missing/);
  assert.ok(empty.readiness.linkedin.checks.some((c) => c.label === 'LinkedIn connected' && c.ok && /Expires in/.test(c.detail)));

  await ready(16);
  const ok = await (await api(`/content/${day(16)._id}/status`, tokenA)).json();
  assert.deepEqual([ok.readiness.linkedin.action, ok.readiness.github.action], ['publish', 'publish']);
  assert.equal(ok.campaign.name, 'GFG POTD');

  await publish(16);
  const done = await (await api(`/content/${day(16)._id}/status`, tokenA)).json();
  assert.deepEqual([done.readiness.linkedin.action, done.readiness.github.action], ['done', 'done']);
  assert.equal(done.logs.length, 2);
  assert.equal((await api(`/content/${day(16)._id}/status`, tokenB)).status, 404);
});

test('status flags expired connections and failed days as retry', async () => {
  await ready(17);
  li.injectPost = [{ status: 422 }];
  await publish(17);
  let s = await (await api(`/content/${day(17)._id}/status`, tokenA)).json();
  assert.equal(s.readiness.linkedin.action, 'retry');
  await Integration.updateOne({ provider: 'linkedin', userId: (await Integration.findOne({ provider: 'linkedin' })).userId }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
  s = await (await api(`/content/${day(17)._id}/status`, tokenA)).json();
  assert.equal(s.readiness.linkedin.action, 'blocked');
  assert.match(s.readiness.linkedin.message, /expired or revoked/);
  const before = sent();
  const b = await (await publish(17)).json();
  assert.equal(b.results.linkedin.status, 'not_attempted');
  assert.equal(sent().posts, before.posts);
  await Integration.updateOne({ provider: 'linkedin' }, { $set: { expiresAt: new Date(Date.now() + 30 * 864e5) } });
});

// ---- history and overdue -------------------------------------------------------------
test('history lists attempts newest first with filters and pagination, per user', async () => {
  const all = await (await api('/history?limit=100', tokenA)).json();
  assert.ok(all.total >= 10);
  const times = all.items.map((i) => new Date(i.createdAt).getTime());
  assert.deepEqual(times, [...times].sort((a, b) => b - a));
  const one = all.items[0];
  for (const f of ['campaignName', 'dayNumber', 'platform', 'status', 'createdAt', 'retryCount']) assert.ok(f in one, f);

  const failed = await (await api('/history?status=failed', tokenA)).json();
  assert.ok(failed.items.length > 0 && failed.items.every((i) => i.status === 'failed'));
  const gits = await (await api('/history?platform=github', tokenA)).json();
  assert.ok(gits.items.every((i) => i.platform === 'github'));
  const p1 = await (await api('/history?limit=3&page=1', tokenA)).json();
  const p2 = await (await api('/history?limit=3&page=2', tokenA)).json();
  assert.equal(p1.items.length, 3);
  assert.ok(p1.pages >= 2 && !p1.items.some((i) => p2.items.find((j) => j._id === i._id)));
  const bare = await (await api(`/history?campaign=${bareCampaign}`, tokenA)).json();
  assert.ok(bare.items.length >= 1 && bare.items.every((i) => i.campaignName === 'No Repo'));

  assert.equal((await (await api('/history', tokenB)).json()).total, 0);
  assert.equal((await api('/history?platform=twitter', tokenA)).status, 422);
  assert.equal((await api('/history?limit=1000', tokenA)).status, 422);
});

test('campaign history is scoped and ownership-checked', async () => {
  const mine = await (await api(`/campaigns/${campaignId}/history?limit=100`, tokenA)).json();
  assert.ok(mine.items.length > 0 && mine.items.every((i) => i.campaignName === 'GFG POTD'));
  assert.equal((await api(`/campaigns/${campaignId}/history`, tokenB)).status, 404);
});

test('overdue lists earlier unpublished days only, newest first', async () => {
  const date = '2026-12-31';
  const expected = (await DailyContent.find({ scheduledDate: { $lt: new Date(`${date}T00:00:00.000Z`) }, overallStatus: { $ne: 'published' } }).sort({ scheduledDate: -1 }).limit(20))
    .map((d) => String(d._id));
  assert.ok(expected.length > 0);
  const r = await (await api(`/dashboard/overdue?date=${date}`, tokenA)).json();
  assert.deepEqual(r.items.map((i) => i._id), expected);
  assert.ok(r.items.every((i) => i.overallStatus !== 'published' && new Date(i.scheduledDate) < new Date(`${date}T00:00:00.000Z`)));
  assert.ok(r.items.every((i) => i.campaignId.name));
  assert.equal((await (await api('/dashboard/overdue?date=2026-12-10', tokenA)).json()).items.length, 0);   // nothing is before the first day
  assert.equal((await (await api(`/dashboard/overdue?date=${date}`, tokenB)).json()).items.length, 0);       // other users see nothing
});
