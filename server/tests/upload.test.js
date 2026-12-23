import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import yazl from 'yazl';
import { env } from '../config/env.js';
import app from '../app.js';
import DailyContent from '../models/DailyContent.js';
import { setStorage, createSupabaseStorage } from '../services/storage.js';
import { buildSampleZip } from '../scripts/sampleZip.js';

// ---- helpers -------------------------------------------------------------------------
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1), Buffer.from([0xff, 0xd9])]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 2)]);
const PDF = Buffer.from('%PDF-1.4\n%%EOF\n');
const pad = (n) => String(n).padStart(2, '0');

class MemoryStorage {
  constructor() { this.files = new Map(); this.uploads = 0; this.failOn = null; }
  async upload(path, buffer) {
    this.uploads += 1;
    if (this.failOn && this.uploads === this.failOn) throw new Error('simulated outage');
    this.files.set(path, buffer);
    return `https://files.test/${path}`;
  }
  async remove(paths) { paths.forEach((p) => this.files.delete(p)); }
}

function makeZip(entries) {
  return new Promise((resolve) => {
    const z = new yazl.ZipFile();
    for (const [name, data] of Object.entries(entries)) z.addBuffer(Buffer.isBuffer(data) ? data : Buffer.from(data), name);
    z.end();
    const chunks = [];
    z.outputStream.on('data', (c) => chunks.push(c)).on('end', () => resolve(Buffer.concat(chunks)));
  });
}

// A complete valid 30-day bundle. `root` puts everything inside one top-level folder.
function goodEntries({ days = 30, root = '' } = {}) {
  const entries = {};
  const manifest = { days: [] };
  for (let d = 1; d <= days; d += 1) {
    const dir = `Day-${pad(d)}`;
    entries[`${root}${dir}/post.txt`] = `Day ${d} post`;
    entries[`${root}${dir}/image.jpg`] = JPG;
    entries[`${root}${dir}/solution.pdf`] = PDF;
    manifest.days.push({ day: d, text: `${dir}/post.txt`, image: `${dir}/image.jpg`, pdf: `${dir}/solution.pdf` });
  }
  entries[`${root}manifest.json`] = JSON.stringify(manifest);
  return { entries, manifest };
}

let server, base, tokenA, tokenB, storage, campaignId, otherCampaignId;
const auth = (t) => ({ Authorization: `Bearer ${t}` });
const json = async (path, token, opts = {}) =>
  fetch(base + path, { ...opts, headers: { 'Content-Type': 'application/json', ...auth(token), ...opts.headers } });

async function postZip(path, token, zipBuffer, name = 'campaign.zip') {
  const fd = new FormData();
  if (zipBuffer) fd.append('file', new Blob([zipBuffer]), name);
  return fetch(base + path, { method: 'POST', headers: auth(token), body: fd });
}
async function putDay(id, token, { text, image, pdf, imageName = 'pic.jpg', pdfName = 'sol.pdf' } = {}) {
  const fd = new FormData();
  if (text !== undefined) fd.append('text', text);
  if (image) fd.append('image', new Blob([image]), imageName);
  if (pdf) fd.append('pdf', new Blob([pdf]), pdfName);
  return fetch(base + `/content/${id}`, { method: 'PUT', headers: auth(token), body: fd });
}
const days = async () => (await (await json(`/campaigns/${campaignId}/content`, tokenA)).json()).items;
const validate = async (zip) => (await postZip(`/campaigns/${campaignId}/validate`, tokenA, zip)).json();

before(async () => {
  await mongoose.connect(env.mongoUri);
  await mongoose.connection.dropDatabase();
  await DailyContent.init();
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
  const reg = async (email) =>
    (await (await fetch(base + '/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'T', email, password: 'password123' }) })).json()).token;
  tokenA = await reg('ua@x.com');
  tokenB = await reg('ub@x.com');
  const mk = async (name) =>
    (await (await json('/campaigns', tokenA, { method: 'POST', body: JSON.stringify({ name, startDate: '2026-12-10' }) })).json()).campaign._id;
  campaignId = await mk('Main');
  otherCampaignId = await mk('Other');
});
beforeEach(() => { storage = new MemoryStorage(); setStorage(storage); });
after(async () => {
  server.close();
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

// ---- validation ----------------------------------------------------------------------
test('valid bundle passes, with or without a top-level folder', async () => {
  for (const root of ['', '30-Day-Campaign/']) {
    const r = await validate(await makeZip(goodEntries({ root }).entries));
    assert.equal(r.valid, true, JSON.stringify(r.errors));
    assert.equal(r.summary.daysReady, 30);
  }
  assert.equal(storage.uploads, 0); // validation never touches storage
});

test('the bundled sample-ZIP generator produces a bundle that passes validation and uploads', async () => {
  const zip = await buildSampleZip({ days: 30 });
  const r = await validate(zip);
  assert.equal(r.valid, true, JSON.stringify(r.errors));
  assert.equal(r.summary.daysReady, 30);
  const up = await postZip(`/campaigns/${campaignId}/content/bulk`, tokenA, zip);
  assert.equal(up.status, 200);
  assert.equal(storage.files.size, 60);
  const [d1] = await days();
  assert.match(d1.linkedin.text, /#DSA #Day1/);
  assert.equal(d1.github.pdfName, 'solution.pdf');
});

test('non-zip, missing file and missing manifest are rejected', async () => {
  assert.equal((await postZip(`/campaigns/${campaignId}/validate`, tokenA, Buffer.from('not a zip'))).status, 422);
  assert.equal((await postZip(`/campaigns/${campaignId}/validate`, tokenA, null)).status, 422);
  const { entries } = goodEntries();
  delete entries['manifest.json'];
  const r = await validate(await makeZip(entries));
  assert.equal(r.valid, false);
  assert.match(r.errors[0].message, /manifest\.json was not found/);
});

test('invalid manifest JSON and wrong shape', async () => {
  let r = await validate(await makeZip({ 'manifest.json': '{oops' }));
  assert.match(r.errors[0].message, /not valid JSON/);
  r = await validate(await makeZip({ 'manifest.json': '{"days": "nope"}' }));
  assert.match(r.errors[0].message, /"days" array/);
});

test('missing days, extra days and duplicates are reported per day', async () => {
  const { entries, manifest } = goodEntries();
  manifest.days = manifest.days.filter((d) => d.day !== 5); // day 5 missing
  manifest.days.push({ day: 31, text: 'x', image: 'x', pdf: 'x' }); // outside the campaign
  manifest.days.push({ ...manifest.days[0] }); // duplicate day 1
  entries['manifest.json'] = JSON.stringify(manifest);
  const r = await validate(await makeZip(entries));
  const msgs = r.errors.map((e) => e.message).join(' | ');
  assert.match(msgs, /Day 5 is missing/);
  assert.match(msgs, /Day 31 is outside/);
  assert.match(msgs, /Day 1 appears more than once/);
});

test('missing files, bad types, bad content, empty and long text', async () => {
  const { entries } = goodEntries();
  delete entries['Day-02/image.jpg'];                         // missing image
  entries['Day-03/solution.pdf'] = Buffer.from('plain text'); // not a PDF
  entries['Day-04/image.jpg'] = PNG;                          // PNG renamed to .jpg
  entries['Day-05/post.txt'] = '   \n ';                      // empty text
  entries['Day-06/post.txt'] = 'x'.repeat(3001);              // too long
  const m = JSON.parse(entries['manifest.json']);
  m.days[6].image = 'Day-07/image.gif'; entries['Day-07/image.gif'] = JPG; // wrong extension
  entries['manifest.json'] = JSON.stringify(m);
  const r = await validate(await makeZip(entries));
  const byDay = (d) => r.errors.filter((e) => e.day === d).map((e) => e.message).join(' ');
  assert.match(byDay(2), /"Day-02\/image\.jpg" was not found/);
  assert.match(byDay(3), /not a valid PDF/);
  assert.match(byDay(4), /not a valid JPEG/);
  assert.match(byDay(5), /empty/);
  assert.match(byDay(6), /3001 characters/);
  assert.match(byDay(7), /unsupported file type \(expected \.jpg, \.jpeg or \.png\)/);
});

test('path traversal in the manifest is rejected', async () => {
  const { entries } = goodEntries();
  const m = JSON.parse(entries['manifest.json']);
  m.days[0].text = '../../etc/passwd';
  m.days[1].image = '/etc/hosts';
  m.days[2].pdf = 'C:\\Windows\\win.ini';
  entries['manifest.json'] = JSON.stringify(m);
  const r = await validate(await makeZip(entries));
  assert.equal(r.errors.filter((e) => /Invalid path/.test(e.message)).length, 3);
});

test('oversize files are rejected without reading them (6 MB of zeros as an image)', async () => {
  const { entries } = goodEntries();
  entries['Day-01/image.jpg'] = Buffer.concat([JPG, Buffer.alloc(6 * 1024 * 1024)]);
  const r = await validate(await makeZip(entries));
  assert.match(r.errors.find((e) => e.day === 1).message, /larger than 5 MB/);
});

test('too many entries and bad archives', async () => {
  const many = {};
  for (let i = 0; i < 501; i += 1) many[`f${i}.txt`] = 'x';
  const res = await postZip(`/campaigns/${campaignId}/validate`, tokenA, await makeZip(many));
  assert.equal(res.status, 422);
  assert.match((await res.json()).message, /too many files/);
});

test('files not in the manifest produce a warning, not an error', async () => {
  const { entries } = goodEntries();
  entries['notes.txt'] = 'scratch';
  entries['__MACOSX/._x'] = 'junk';
  const r = await validate(await makeZip(entries));
  assert.equal(r.valid, true);
  assert.match(r.warnings[0].message, /1 file\(s\)/);
});

// ---- bulk upload ---------------------------------------------------------------------
test('bulk upload stores 60 files and fills all 30 days', async () => {
  const res = await postZip(`/campaigns/${campaignId}/content/bulk`, tokenA, await makeZip(goodEntries().entries));
  assert.equal(res.status, 200);
  assert.equal((await res.json()).updatedDays, 30);
  assert.equal(storage.files.size, 60);
  const items = await days();
  assert.ok(items.every((i) => i.linkedin.text && i.linkedin.imageUrl && i.github.pdfUrl && i.github.pdfName === 'solution.pdf'));
  assert.equal(items[0].linkedin.text, 'Day 1 post');
  assert.ok(items.every((i) => i.overallStatus === 'pending' && i.linkedin.status === 'pending'));
  assert.ok(items[0].linkedin.imageUrl.includes(`/${items[0].userId}/${campaignId}/day-01/`));
});

test('re-uploading replaces files and deletes the old ones', async () => {
  const before = (await days())[0].linkedin.imagePath;
  storage.files.set(before, JPG); // as if it were still in storage
  const { entries } = goodEntries();
  entries['Day-01/post.txt'] = 'Updated day one';
  const res = await postZip(`/campaigns/${campaignId}/content/bulk`, tokenA, await makeZip(entries));
  assert.equal(res.status, 200);
  const after = (await days())[0];
  assert.equal(after.linkedin.text, 'Updated day one');
  assert.notEqual(after.linkedin.imagePath, before);
  assert.equal(storage.files.has(before), false);
  assert.equal(storage.files.size, 60); // this run's 60 new files only; the replaced one was deleted
});

test('validation failure uploads nothing and changes nothing', async () => {
  const snapshot = JSON.stringify(await days());
  const { entries } = goodEntries();
  delete entries['Day-09/solution.pdf'];
  const res = await postZip(`/campaigns/${campaignId}/content/bulk`, tokenA, await makeZip(entries));
  assert.equal(res.status, 422);
  assert.ok((await res.json()).errors.length >= 1);
  assert.equal(storage.uploads, 0);
  assert.equal(JSON.stringify(await days()), snapshot);
});

test('storage outage mid-upload rolls everything back', async () => {
  const snapshot = JSON.stringify(await days());
  storage.failOn = 10;
  const { entries } = goodEntries();
  entries['Day-01/post.txt'] = 'should not be saved';
  const res = await postZip(`/campaigns/${campaignId}/content/bulk`, tokenA, await makeZip(entries));
  assert.equal(res.status, 500);
  assert.equal(storage.files.size, 0);                       // every staged file removed
  assert.equal(JSON.stringify(await days()), snapshot);      // database untouched
});

test('already-published platforms are skipped, not overwritten', async () => {
  const [, , d3, d4] = await days();
  await DailyContent.updateOne({ _id: d3._id }, { $set: { 'linkedin.status': 'published', overallStatus: 'partial' } });
  await DailyContent.updateOne({ _id: d4._id }, { $set: { 'linkedin.status': 'published', 'github.status': 'published', overallStatus: 'published' } });
  const { entries, manifest } = goodEntries();
  entries['Day-03/post.txt'] = 'SHOULD BE IGNORED';
  manifest.days = manifest.days.filter((d) => d.day !== 4); // day 4 fully published: may be omitted
  entries['manifest.json'] = JSON.stringify(manifest);

  const res = await postZip(`/campaigns/${campaignId}/content/bulk`, tokenA, await makeZip(entries));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.ok(body.warnings.some((w) => w.day === 3));
  const after = await days();
  assert.equal(after[2].linkedin.text, d3.linkedin.text);            // text unchanged
  assert.equal(after[2].linkedin.imagePath, d3.linkedin.imagePath);  // image unchanged
  assert.notEqual(after[2].github.pdfPath, d3.github.pdfPath);       // pdf still replaced
  assert.equal(after[2].overallStatus, 'partial');
  assert.equal(after[3].github.pdfPath, d4.github.pdfPath);
  assert.equal(after[3].overallStatus, 'published');
});

test('a failed platform becomes pending again once its content is replaced', async () => {
  const [d1] = await days();
  await DailyContent.updateOne({ _id: d1._id }, { $set: { 'github.status': 'failed', 'github.error': 'boom', overallStatus: 'failed' } });
  const res = await postZip(`/campaigns/${campaignId}/content/bulk`, tokenA, await makeZip(goodEntries().entries));
  assert.equal(res.status, 200);
  const after = (await days())[0];
  assert.equal(after.github.status, 'pending');
  assert.equal(after.github.error, '');
  assert.equal(after.overallStatus, 'pending');
});

test('another user cannot validate or upload to my campaign', async () => {
  const zip = await makeZip(goodEntries().entries);
  for (const p of ['validate', 'content/bulk']) {
    assert.equal((await postZip(`/campaigns/${campaignId}/${p}`, tokenB, zip)).status, 404);
  }
  assert.equal((await postZip(`/campaigns/${campaignId}/validate`, null, zip)).status, 401);
});

test('storage not configured gives a clear 503 (validation still works)', async () => {
  setStorage(null);
  delete process.env.SUPABASE_URL;
  const zip = await makeZip(goodEntries().entries);
  assert.equal((await postZip(`/campaigns/${campaignId}/validate`, tokenA, zip)).status, 200);
  const res = await postZip(`/campaigns/${campaignId}/content/bulk`, tokenA, zip);
  assert.equal(res.status, 503);
  assert.match((await res.json()).message, /not configured/);
});

// ---- single-day upload ---------------------------------------------------------------
test('single day: replace image and pdf, old files removed', async () => {
  const [, d2] = await days();
  const r1 = await putDay(d2._id, tokenA, { text: 'new text', image: JPG, pdf: PDF, pdfName: 'my solution (1).pdf' });
  assert.equal(r1.status, 200);
  const a = (await r1.json()).item;
  assert.equal(a.github.pdfName, 'my_solution__1_.pdf');
  assert.equal(storage.files.size, 2);

  const r2 = await putDay(d2._id, tokenA, { image: PNG, imageName: 'p.png' });
  assert.equal(r2.status, 200);
  assert.equal(storage.files.has(a.linkedin.imagePath), false);   // old image gone
  assert.equal(storage.files.has(a.github.pdfPath), true);        // pdf untouched
  assert.equal((await r2.json()).item.linkedin.text, 'new text');
});

test('single day: wrong types are rejected and nothing is stored', async () => {
  const [, d2] = await days();
  assert.equal((await putDay(d2._id, tokenA, { image: PDF, imageName: 'a.jpg' })).status, 422);
  assert.equal((await putDay(d2._id, tokenA, { pdf: JPG })).status, 422);
  assert.equal((await putDay(d2._id, tokenA, { image: Buffer.alloc(6 * 1024 * 1024, 0xff), imageName: 'big.jpg' })).status, 422);
  assert.equal(storage.files.size, 0);
});

test('single day: locked platforms return 409 and store nothing', async () => {
  const [, , d3] = await days(); // day 3 linkedin published from an earlier test
  const r = await putDay(d3._id, tokenA, { image: JPG });
  assert.equal(r.status, 409);
  assert.equal(storage.files.size, 0);
  assert.equal((await putDay(d3._id, tokenA, { pdf: PDF })).status, 200); // github side is still open
});

test('single day: other users get 404 and uploads are not stored', async () => {
  const [d1] = await days();
  assert.equal((await putDay(d1._id, tokenB, { image: JPG })).status, 404);
  assert.equal(storage.files.size, 0);
});

// ---- Supabase adapter ----------------------------------------------------------------
test('Supabase adapter calls the storage API correctly (stubbed fetch)', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), method: init?.method, auth: init?.headers instanceof Headers ? init.headers.get('authorization') : init?.headers?.Authorization });
    return new Response(JSON.stringify({ Key: 'ok', message: 'done' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  const s = createSupabaseStorage({ url: 'https://proj.supabase.co', serviceKey: 'service-key', bucket: 'contentpilot', fetchImpl });
  const url = await s.upload('u/c/day-01/abc-image.jpg', JPG, 'image/jpeg');
  assert.equal(url, 'https://proj.supabase.co/storage/v1/object/public/contentpilot/u/c/day-01/abc-image.jpg');
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].url, 'https://proj.supabase.co/storage/v1/object/contentpilot/u/c/day-01/abc-image.jpg');
  assert.equal(calls[0].auth, 'Bearer service-key');
  await s.remove(['u/c/day-01/abc-image.jpg']);
  assert.equal(calls[1].method, 'DELETE');

  const failing = createSupabaseStorage({
    url: 'https://proj.supabase.co', serviceKey: 'k', bucket: 'b',
    fetchImpl: async () => new Response(JSON.stringify({ message: 'Bucket not found', error: 'Bucket not found', statusCode: '404' }), { status: 404, headers: { 'Content-Type': 'application/json' } }),
  });
  await assert.rejects(failing.upload('x.jpg', JPG, 'image/jpeg'), /File storage failed: Bucket not found/);
});
