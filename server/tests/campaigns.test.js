import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { env } from '../config/env.js';
import app from '../app.js';
import DailyContent from '../models/DailyContent.js';
import Campaign from '../models/Campaign.js';
import PublishLog from '../models/PublishLog.js';

let server, base, tokenA, tokenB;
const call = (token) => (path, opts = {}) =>
  fetch(base + path, {
    method: opts.method || 'GET',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
let A, B;

before(async () => {
  await mongoose.connect(env.mongoUri);
  await mongoose.connection.dropDatabase();
  await DailyContent.init();
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
  const reg = async (email) =>
    (await (await fetch(base + '/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'T', email, password: 'password123' }) })).json()).token;
  tokenA = await reg('a@x.com');
  tokenB = await reg('b@x.com');
  A = call(tokenA);
  B = call(tokenB);
});
after(async () => {
  server.close();
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

const valid = { name: 'GFG POTD', description: 'Daily problems', startDate: '2026-12-10', github: { repo: 'sahil/GFG-POTD', branch: 'main', folder: '/solutions//2026/' } };
let campaignId;

test('create validates input', async () => {
  const bad = [
    { ...valid, name: '' },
    { ...valid, startDate: '10-12-2026' },
    { ...valid, startDate: '2026-02-31' },
    { ...valid, durationDays: 0 },
    { ...valid, durationDays: 400 },
    { ...valid, skipDays: -1 },
    { ...valid, skipDays: 31 },
    { ...valid, publishTime: '25:00' },
    { ...valid, publishTime: { a: 1 } },
    { ...valid, github: { repo: 'not a repo' } },
    { ...valid, github: { repo: 'a/b', folder: '../secrets' } },
  ];
  for (const body of bad) assert.equal((await A('/campaigns', { method: 'POST', body })).status, 422, JSON.stringify(body));
  assert.equal((await call(null)('/campaigns', { method: 'POST', body: valid })).status, 401);
});

test('create makes 30 dated day records and normalises the folder', async () => {
  const r = await A('/campaigns', { method: 'POST', body: valid });
  assert.equal(r.status, 201);
  const { campaign } = await r.json();
  campaignId = campaign._id;
  assert.equal(campaign.durationDays, 30);
  assert.equal(campaign.github.folder, 'solutions/2026');

  const items = (await (await A(`/campaigns/${campaignId}/content`)).json()).items;
  assert.equal(items.length, 30);
  assert.deepEqual(items.map((i) => i.dayNumber), Array.from({ length: 30 }, (_, i) => i + 1));
  assert.equal(items[0].scheduledDate, '2026-12-10T00:00:00.000Z');
  assert.equal(items[29].scheduledDate, '2027-01-08T00:00:00.000Z');
  assert.ok(items.every((i) => i.linkedin.status === 'pending' && i.github.status === 'pending' && i.overallStatus === 'pending'));
});

test('custom duration', async () => {
  const r = await A('/campaigns', { method: 'POST', body: { ...valid, name: 'Short', durationDays: 7 } });
  const { campaign } = await r.json();
  assert.equal(await DailyContent.countDocuments({ campaignId: campaign._id }), 7);
});

test('list shows counts', async () => {
  const { campaigns } = await (await A('/campaigns')).json();
  assert.equal(campaigns.length, 2);
  const c = campaigns.find((x) => x._id === campaignId);
  assert.deepEqual(c.counts, { total: 30, published: 0, failed: 0, pending: 30 });
});

test('ownership: other users get 404 and cannot modify', async () => {
  const [{ _id: dayId }] = (await (await A(`/campaigns/${campaignId}/content`)).json()).items;
  for (const [path, method, body] of [
    [`/campaigns/${campaignId}`, 'GET'],
    [`/campaigns/${campaignId}`, 'PUT', { name: 'hijack' }],
    [`/campaigns/${campaignId}`, 'DELETE'],
    [`/campaigns/${campaignId}/content`, 'GET'],
    [`/content/${dayId}`, 'GET'],
    [`/content/${dayId}`, 'PUT', { text: 'hijack' }],
  ]) {
    assert.equal((await B(path, { method, body })).status, 404, `${method} ${path}`);
  }
  assert.equal((await Campaign.findById(campaignId)).name, 'GFG POTD');
  assert.equal((await B('/campaigns/not-an-id')).status, 422);
});

test('edit text; client cannot set status or ids; length limit', async () => {
  const [day1] = (await (await A(`/campaigns/${campaignId}/content`)).json()).items;
  let r = await A(`/content/${day1._id}`, { method: 'PUT', body: { text: 'Day 1 post', linkedin: { status: 'published', postId: 'x' }, overallStatus: 'published' } });
  assert.equal(r.status, 200);
  const { item } = await r.json();
  assert.equal(item.linkedin.text, 'Day 1 post');
  assert.equal(item.linkedin.status, 'pending');
  assert.equal(item.linkedin.postId, '');
  assert.equal(item.overallStatus, 'pending');

  r = await A(`/content/${day1._id}`, { method: 'PUT', body: { text: 'x'.repeat(3001) } });
  assert.equal(r.status, 422);
  r = await A(`/content/${day1._id}`, { method: 'PUT', body: {} });
  assert.equal(r.status, 422);
});

test('text is locked once published, publishing or uncertain', async () => {
  const [, d2, d3, d4] = (await (await A(`/campaigns/${campaignId}/content`)).json()).items;
  for (const [d, status] of [[d2, 'published'], [d3, 'publishing'], [d4, 'uncertain']]) {
    await DailyContent.updateOne({ _id: d._id }, { $set: { 'linkedin.status': status, 'linkedin.text': 'original' } });
    const r = await A(`/content/${d._id}`, { method: 'PUT', body: { text: 'changed' } });
    assert.equal(r.status, 409, status);
    assert.equal((await DailyContent.findById(d._id)).linkedin.text, 'original');
  }
  // failed posts stay editable so they can be fixed before retrying
  await DailyContent.updateOne({ _id: d2._id }, { $set: { 'linkedin.status': 'failed' } });
  assert.equal((await A(`/content/${d2._id}`, { method: 'PUT', body: { text: 'fixed' } })).status, 200);
});

test('changing start date reschedules unpublished days only', async () => {
  const items0 = (await (await A(`/campaigns/${campaignId}/content`)).json()).items;
  await DailyContent.updateOne({ _id: items0[4]._id }, { $set: { overallStatus: 'published' } }); // day 5
  const r = await A(`/campaigns/${campaignId}`, { method: 'PUT', body: { startDate: '2026-12-20', github: { branch: 'dev' } } });
  assert.equal(r.status, 200);
  const { campaign } = await r.json();
  assert.equal(campaign.github.branch, 'dev');
  assert.equal(campaign.github.repo, 'sahil/GFG-POTD'); // untouched fields preserved
  const items = (await (await A(`/campaigns/${campaignId}/content`)).json()).items;
  assert.equal(items[0].scheduledDate, '2026-12-20T00:00:00.000Z');
  assert.equal(items[29].scheduledDate, '2027-01-18T00:00:00.000Z');
  assert.equal(items[4].scheduledDate, items0[4].scheduledDate); // published day keeps its date
});

test('dashboard today follows the date the client sends', async () => {
  let { items } = await (await A('/dashboard/today?date=2026-12-21')).json();
  assert.equal(items.length, 1);
  assert.equal(items[0].dayNumber, 2);
  ({ items } = await (await A('/dashboard/today?date=2030-01-01')).json());
  assert.equal(items.length, 0);
  assert.equal((await A('/dashboard/today?date=garbage')).status, 200); // falls back to UTC today
});

test('delete cascades to content and logs', async () => {
  await PublishLog.create({ userId: (await Campaign.findById(campaignId)).userId, campaignId, contentId: new mongoose.Types.ObjectId(), dayNumber: 1, platform: 'github', status: 'failed' });
  assert.equal((await A(`/campaigns/${campaignId}`, { method: 'DELETE' })).status, 200);
  assert.equal(await DailyContent.countDocuments({ campaignId }), 0);
  assert.equal(await PublishLog.countDocuments({ campaignId }), 0);
  assert.equal((await A(`/campaigns/${campaignId}`)).status, 404);
});

test('skipDays spaces scheduled dates and stores publishTime', async () => {
  const r = await A('/campaigns', {
    method: 'POST',
    body: { name: 'Spaced', startDate: '2026-12-01', durationDays: 4, skipDays: 2, publishTime: '18:30' },
  });
  assert.equal(r.status, 201);
  const { campaign } = await r.json();
  assert.equal(campaign.skipDays, 2);
  assert.equal(campaign.publishTime, '18:30');

  let items = (await (await A(`/campaigns/${campaign._id}/content`)).json()).items;
  assert.deepEqual(
    items.map((i) => i.scheduledDate.slice(0, 10)),
    ['2026-12-01', '2026-12-04', '2026-12-07', '2026-12-10']
  );

  // Mark Day 2 as published, then change skipDays to 1 and publishTime to 08:15
  await DailyContent.updateOne({ _id: items[1]._id }, { $set: { overallStatus: 'published' } });
  const upd = await A(`/campaigns/${campaign._id}`, { method: 'PUT', body: { skipDays: 1, publishTime: '08:15' } });
  assert.equal(upd.status, 200);
  const updated = (await upd.json()).campaign;
  assert.equal(updated.skipDays, 1);
  assert.equal(updated.publishTime, '08:15');

  items = (await (await A(`/campaigns/${campaign._id}/content`)).json()).items;
  assert.deepEqual(
    items.map((i) => i.scheduledDate.slice(0, 10)),
    ['2026-12-01', '2026-12-04', '2026-12-05', '2026-12-07']
  );
});
