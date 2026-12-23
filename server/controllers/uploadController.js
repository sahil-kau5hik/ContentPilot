import DailyContent from '../models/DailyContent.js';
import { AppError } from '../utils/AppError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { readZip } from '../services/zipReader.js';
import { validateBundle } from '../services/bundleValidator.js';
import { commitDay, objectPath, removeFiles, uploadFiles } from '../services/contentUpdater.js';
import { safeName } from '../services/fileValidation.js';

async function inspectZip(req) {
  if (!req.file) throw new AppError('Choose a ZIP file to upload (form field "file")', 422);
  const bundle = await readZip(req.file.buffer);
  const existing = await DailyContent.find({ campaignId: req.campaign._id });
  return { existing, ...validateBundle(bundle, req.campaign, existing) };
}

export const validateZip = asyncHandler(async (req, res) => {
  const { errors, warnings, days } = await inspectZip(req);
  res.json({
    valid: errors.length === 0,
    errors,
    warnings,
    summary: { totalDays: req.campaign.durationDays, daysReady: days.size, errorCount: errors.length },
  });
});

export const bulkUpload = asyncHandler(async (req, res) => {
  const { existing, errors, warnings, days } = await inspectZip(req);
  if (errors.length) return res.status(422).json({ message: 'The ZIP failed validation. Nothing was uploaded.', errors, warnings });

  const byDay = new Map(existing.map((c) => [c.dayNumber, c]));
  const base = { userId: req.user._id, campaignId: req.campaign._id };

  // 1. Upload every file. If any upload fails, all of them are rolled back and the database is untouched.
  const jobs = [];
  for (const [day, d] of days) {
    if (d.image) jobs.push({ day, kind: 'image', name: d.image.name, buffer: d.image.buffer, mime: d.image.mime, path: objectPath({ ...base, day, kind: 'image', ext: d.image.ext }) });
    if (d.pdf) jobs.push({ day, kind: 'pdf', name: safeName(d.pdf.name, 'solution.pdf'), buffer: d.pdf.buffer, mime: d.pdf.mime, path: objectPath({ ...base, day, kind: 'pdf', ext: d.pdf.ext }) });
  }
  const uploaded = await uploadFiles(jobs);
  const staged = new Map();
  for (const { job, url } of uploaded) {
    if (!staged.has(job.day)) staged.set(job.day, {});
    staged.get(job.day)[job.kind] = { path: job.path, url, name: job.name };
  }

  // 2. Write to the database, one guarded update per day.
  const updated = [];
  const skipped = [];
  const oldPaths = [];
  const unused = [];
  for (const [day, d] of days) {
    const s = staged.get(day) || {};
    if (d.text === undefined && !s.image && !s.pdf) continue;
    const { applied, oldPaths: old } = await commitDay(byDay.get(day)._id, req.user._id, { text: d.text, image: s.image, pdf: s.pdf });
    oldPaths.push(...old);
    // A platform that became locked after validation is skipped, and its new file discarded.
    if (!applied.linkedin && (d.text !== undefined || s.image)) { skipped.push({ day, platform: 'linkedin' }); if (s.image) unused.push(s.image.path); }
    if (!applied.github && s.pdf) { skipped.push({ day, platform: 'github' }); unused.push(s.pdf.path); }
    if (applied.linkedin || applied.github) updated.push(day);
  }

  // 3. Remove replaced and unused files. Failures here only leave harmless orphans.
  await removeFiles([...oldPaths, ...unused]);

  res.json({ updatedDays: updated.length, updated, skipped, warnings });
});
