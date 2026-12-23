import crypto from 'node:crypto';
import DailyContent from '../models/DailyContent.js';
import { getStorage } from './storage.js';
import { computeOverall } from '../utils/status.js';

const pad = (n) => String(n).padStart(2, '0');

// Object keys are unguessable (random id) because the bucket is public.
export const objectPath = ({ userId, campaignId, day, kind, ext }) =>
  `${userId}/${campaignId}/day-${pad(day)}/${crypto.randomUUID()}-${kind}${ext}`;

/**
 * Uploads files with limited concurrency. All-or-nothing: if any upload fails, everything
 * already uploaded by this call is removed and the error is rethrown.
 * jobs: [{ path, buffer, mime }] -> [{ job, url }]
 */
export async function uploadFiles(jobs, concurrency = 4) {
  if (!jobs.length) return [];
  const storage = getStorage();
  const done = [];
  let failure = null;
  let next = 0;

  async function worker() {
    while (!failure) {
      const job = jobs[next++];
      if (!job) return;
      try {
        done.push({ job, url: await storage.upload(job.path, job.buffer, job.mime) });
      } catch (e) {
        failure = failure || e;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, jobs.length) }, worker));

  if (failure) {
    await storage.remove(done.map((d) => d.job.path));
    throw failure;
  }
  return done;
}

export const removeFiles = (paths) => (paths.length ? getStorage().remove(paths) : Promise.resolve());

/**
 * Writes already-uploaded files and/or text onto one day record.
 * Each platform is updated with a guarded query that only matches while that platform is
 * pending or failed, so content can never change underneath a publish that has started.
 * Changed content resets the platform to "pending" and clears its error.
 *
 * staged: { text?, image?: {path,url}, pdf?: {path,url,name} }
 * Returns { applied: {linkedin, github}, oldPaths, item }
 */
export async function commitDay(contentId, userId, staged) {
  const editable = ['pending', 'failed'];
  const applied = { linkedin: false, github: false };
  const oldPaths = [];

  if (staged.text !== undefined || staged.image) {
    const set = { 'linkedin.status': 'pending', 'linkedin.error': '' };
    if (staged.text !== undefined) set['linkedin.text'] = staged.text;
    if (staged.image) {
      set['linkedin.imageUrl'] = staged.image.url;
      set['linkedin.imagePath'] = staged.image.path;
    }
    const before = await DailyContent.findOneAndUpdate(
      { _id: contentId, userId, 'linkedin.status': { $in: editable } },
      { $set: set },
      { runValidators: true }
    );
    if (before) {
      applied.linkedin = true;
      if (staged.image && before.linkedin.imagePath) oldPaths.push(before.linkedin.imagePath);
    }
  }

  if (staged.pdf) {
    const before = await DailyContent.findOneAndUpdate(
      { _id: contentId, userId, 'github.status': { $in: editable } },
      { $set: { 'github.status': 'pending', 'github.error': '', 'github.pdfUrl': staged.pdf.url, 'github.pdfPath': staged.pdf.path, 'github.pdfName': staged.pdf.name } }
    );
    if (before) {
      applied.github = true;
      if (before.github.pdfPath) oldPaths.push(before.github.pdfPath);
    }
  }

  let item = await DailyContent.findById(contentId);
  if (item && (applied.linkedin || applied.github)) {
    const overall = computeOverall(item.linkedin.status, item.github.status);
    if (overall !== item.overallStatus) item = await DailyContent.findByIdAndUpdate(contentId, { $set: { overallStatus: overall } }, { returnDocument: 'after' });
  }
  return { applied, oldPaths, item };
}
