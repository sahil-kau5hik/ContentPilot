import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import '../config/env.js';
import app from '../app.js';
import User from '../models/User.js';
import DailyContent from '../models/DailyContent.js';
import Campaign from '../models/Campaign.js';
import { env } from '../config/env.js';

let server, base, token;
const api = (path, opts = {}) =>
  fetch(base + path, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...opts.headers },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });

before(async () => {
  await mongoose.connect(env.mongoUri);
  await mongoose.connection.dropDatabase();
  await Promise.all([User.init(), DailyContent.init()]);
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
});
after(async () => {
  server.close();
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

test('register rejects weak password and bad email', async () => {
  let r = await api('/auth/register', { method: 'POST', body: { name: 'S', email: 'x@y.com', password: 'short' } });
  assert.equal(r.status, 422);
  r = await api('/auth/register', { method: 'POST', body: { name: 'S', email: 'nope', password: 'longenough1' } });
  assert.equal(r.status, 422);
});

test('register, duplicate, login, me', async () => {
  let r = await api('/auth/register', { method: 'POST', body: { name: 'Sahil', email: 'Sahil@Example.com', password: 'password123' } });
  assert.equal(r.status, 201);
  const body = await r.json();
  assert.ok(body.token);
  assert.equal(body.user.password, undefined);

  const stored = await User.findOne({ email: 'sahil@example.com' }).select('+password');
  assert.notEqual(stored.password, 'password123'); // hashed

  r = await api('/auth/register', { method: 'POST', body: { name: 'Sahil', email: 'sahil@example.com', password: 'password123' } });
  assert.equal(r.status, 409);

  r = await api('/auth/login', { method: 'POST', body: { email: 'sahil@example.com', password: 'wrongpass1' } });
  assert.equal(r.status, 401);

  r = await api('/auth/login', { method: 'POST', body: { email: 'sahil@example.com', password: 'password123' } });
  assert.equal(r.status, 200);
  token = (await r.json()).token;

  r = await api('/auth/me');
  assert.equal(r.status, 200);
  assert.equal((await r.json()).user.email, 'sahil@example.com');
});

test('protected routes reject missing/bad tokens', async () => {
  const saved = token;
  token = null;
  assert.equal((await api('/dashboard/stats')).status, 401);
  token = 'garbage';
  assert.equal((await api('/dashboard/stats')).status, 401);
  token = saved;
});

test('dashboard stats, today and activity', async () => {
  const user = await User.findOne({ email: 'sahil@example.com' });
  const camp = await Campaign.create({ userId: user._id, name: 'GFG POTD', startDate: new Date() });
  const today = new Date(); today.setUTCHours(0, 0, 0, 0);
  const mk = (n, overallStatus) =>
    DailyContent.create({ campaignId: camp._id, userId: user._id, dayNumber: n, scheduledDate: new Date(today.getTime() + (n - 1) * 864e5), overallStatus });
  await mk(1, 'pending'); await mk(2, 'published'); await mk(3, 'failed'); await mk(4, 'pending');

  let r = await api('/dashboard/stats');
  assert.deepEqual(await r.json(), { total: 4, published: 1, pending: 2, failed: 1 });

  r = await api('/dashboard/today');
  const t = await r.json();
  assert.equal(t.items.length, 1);
  assert.equal(t.items[0].dayNumber, 1);
  assert.equal(t.items[0].campaignId.name, 'GFG POTD');

  r = await api('/dashboard/activity');
  assert.deepEqual((await r.json()).items, []);
});

test('unique index: one record per campaign and day', async () => {
  const c = await DailyContent.findOne();
  await assert.rejects(DailyContent.create({ campaignId: c.campaignId, userId: c.userId, dayNumber: c.dayNumber, scheduledDate: new Date() }));
});

test('ownership: another user sees nothing', async () => {
  const r = await api('/auth/register', { method: 'POST', body: { name: 'Other', email: 'o@example.com', password: 'password123' } });
  const saved = token;
  token = (await r.json()).token;
  assert.deepEqual(await (await api('/dashboard/stats')).json(), { total: 0, published: 0, pending: 0, failed: 0 });
  token = saved;
});
