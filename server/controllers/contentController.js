import DailyContent from '../models/DailyContent.js';
import { AppError } from '../utils/AppError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { LOCKED_STATUSES } from '../utils/status.js';
import { validateImage, validatePdf, safeName } from '../services/fileValidation.js';
import { publishGithub } from '../services/githubPublisher.js';
import IdempotencyKey, { KEY_TTL_MS } from '../models/IdempotencyKey.js';
import PublishLog from '../models/PublishLog.js';
import { getReadiness } from '../services/readiness.js';
import { publishDay } from '../services/publishOrchestrator.js';
import { publishLinkedin, resolveLinkedin } from '../services/linkedinPublisher.js';
import { commitDay, objectPath, removeFiles, uploadFiles } from '../services/contentUpdater.js';

export const getContent = asyncHandler(async (req, res) => {
  const item = await DailyContent.findOne({ _id: req.params.id, userId: req.user._id }).populate('campaignId', 'name publishTime skipDays');
  if (!item) throw new AppError('Content not found', 404);
  res.json({ item });
});

/**
 * Edits one day: LinkedIn text, image and/or GitHub PDF (JSON for text only, multipart when files are sent).
 * Only these fields are accepted. Statuses, post IDs and URLs are never taken from the client.
 */
export const updateContent = asyncHandler(async (req, res) => {
  const item = req.content; // ownership already verified by loadContent
  const { text } = req.body;
  const imageFile = req.files?.image?.[0];
  const pdfFile = req.files?.pdf?.[0];
  if (text === undefined && !imageFile && !pdfFile) throw new AppError('Nothing to update: send text, an image or a PDF', 422);

  let image;
  let pdf;
  if (imageFile) {
    const r = validateImage(imageFile.buffer, imageFile.originalname);
    if (!r.ok) throw new AppError(r.error, 422);
    image = { ...r, buffer: imageFile.buffer };
  }
  if (pdfFile) {
    const r = validatePdf(pdfFile.buffer, pdfFile.originalname);
    if (!r.ok) throw new AppError(r.error, 422);
    pdf = { ...r, buffer: pdfFile.buffer, name: safeName(pdfFile.originalname, 'solution.pdf') };
  }

  const touchesLinkedin = text !== undefined || image;
  if (touchesLinkedin && LOCKED_STATUSES.includes(item.linkedin.status)) {
    throw new AppError('This post is already published or in progress, so its text and image can no longer be changed', 409);
  }
  if (pdf && LOCKED_STATUSES.includes(item.github.status)) {
    throw new AppError('This PDF is already published or in progress, so it can no longer be replaced', 409);
  }

  const base = { userId: req.user._id, campaignId: item.campaignId, day: item.dayNumber };
  const jobs = [];
  if (image) jobs.push({ kind: 'image', buffer: image.buffer, mime: image.mime, path: objectPath({ ...base, kind: 'image', ext: image.ext }) });
  if (pdf) jobs.push({ kind: 'pdf', name: pdf.name, buffer: pdf.buffer, mime: pdf.mime, path: objectPath({ ...base, kind: 'pdf', ext: pdf.ext }) });

  const uploaded = await uploadFiles(jobs);
  const staged = { text };
  for (const { job, url } of uploaded) staged[job.kind] = { path: job.path, url, name: job.name };

  const { applied, oldPaths, item: updated } = await commitDay(item._id, req.user._id, staged);

  // The record can lock between the check above and the write; discard what was not applied.
  const lostLinkedin = touchesLinkedin && !applied.linkedin;
  const lostGithub = pdf && !applied.github;
  if (lostLinkedin || lostGithub) {
    await removeFiles([
      ...(lostLinkedin && staged.image ? [staged.image.path] : []),
      ...(lostGithub ? [staged.pdf.path] : []),
      ...oldPaths,
    ]);
    throw new AppError('This day was published while you were editing, so the change was not saved', 409);
  }
  await removeFiles(oldPaths);
  res.json({ item: updated });
});

// 200 means the attempt ran; check result.status for published / failed / uncertain.
// 4xx means nothing was attempted (not connected, nothing to upload, already published, in progress).
export const publishGithubFile = asyncHandler(async (req, res) => {
  res.json(await publishGithub(req.params.id, req.user._id));
});

// Same contract as the GitHub endpoint: 200 means the attempt ran (see result.status); 4xx means nothing was sent.
export const publishLinkedinPost = asyncHandler(async (req, res) => {
  res.json(await publishLinkedin(req.params.id, req.user._id));
});

// The user's answer after checking their LinkedIn profile for a post whose result was unknown.
export const resolveLinkedinPost = asyncHandler(async (req, res) => {
  res.json(await resolveLinkedin(req.params.id, req.user._id, req.body));
});

const IDEMPOTENCY_STALE_MS = 10 * 60 * 1000;

// What would happen if this day were published now, plus its latest history. Sends nothing.
export const getStatus = asyncHandler(async (req, res) => {
  const { item, campaign, linkedin, github } = await getReadiness(req.params.id, req.user._id);
  const logs = await PublishLog.find({ contentId: item._id }).sort({ createdAt: -1 }).limit(8);
  res.json({
    item,
    campaign: { _id: campaign._id, name: campaign.name, publishTime: campaign.publishTime, skipDays: campaign.skipDays, github: campaign.github },
    readiness: { linkedin, github },
    logs,
  });
});

/**
 * The one-click publish. The body must contain confirm: true, so a stray or replayed request cannot publish.
 * An optional Idempotency-Key header makes a client retry safe: the same key returns the first request's answer
 * instead of running again, and a second request with the same key while the first is running gets 409.
 */
export const publishDayHandler = asyncHandler(async (req, res) => {
  const userId = req.user._id;
  const key = req.get('Idempotency-Key');
  if (key !== undefined && !/^[\w.:-]{8,128}$/.test(key)) throw new AppError('Idempotency-Key must be 8-128 characters (letters, digits, . _ : -)', 422);
  if (!key) return res.json(await publishDay(req.params.id, userId));

  await IdempotencyKey.deleteOne({ userId, key, createdAt: { $lt: new Date(Date.now() - KEY_TTL_MS) } }); // expired
  try {
    await IdempotencyKey.create({ userId, key, contentId: req.params.id });
  } catch (e) {
    if (e.code !== 11000) throw e;
    const existing = await IdempotencyKey.findOne({ userId, key });
    if (!existing) throw new AppError('Please try again', 409);
    if (String(existing.contentId) !== String(req.params.id)) throw new AppError('This Idempotency-Key was already used for a different day', 422);
    if (existing.state === 'done') {
      res.set('Idempotent-Replay', 'true');
      return res.json(existing.response);
    }
    // A request that died mid-way leaves its key "processing". After a while a retry may take it over;
    // the platforms' own atomic claims still prevent any double publish.
    const stale = Date.now() - existing.startedAt.getTime() > IDEMPOTENCY_STALE_MS;
    const took = stale && (await IdempotencyKey.updateOne({ _id: existing._id, state: 'processing', startedAt: existing.startedAt }, { $set: { startedAt: new Date() } })).modifiedCount === 1;
    if (!took) throw new AppError('This publish request is already running', 409);
  }

  try {
    const out = JSON.parse(JSON.stringify(await publishDay(req.params.id, userId)));
    await IdempotencyKey.updateOne({ userId, key }, { $set: { state: 'done', response: out } });
    res.json(out);
  } catch (e) {
    // Nothing was attempted (for example the day does not exist), so let the same key be used again.
    await IdempotencyKey.deleteOne({ userId, key });
    throw e;
  }
});
