import path from 'node:path';
import { validateImage, validatePdf, validateText } from './fileValidation.js';
import { LIMITS } from './limits.js';
import { LOCKED_STATUSES } from '../utils/status.js';

const MB = 1024 * 1024;
const norm = (p) => String(p).replace(/\\/g, '/');

function findManifest(files, oversize) {
  const isManifest = (n) => /^(?:[^/]+\/)?manifest\.json$/i.test(n);
  const found = [...files.keys(), ...oversize].filter(isManifest);
  return found;
}

/**
 * Checks an extracted ZIP against a campaign. Pure function: no database or storage access.
 * `existing` is the campaign's current day records, used to skip platforms that are already
 * published or in flight (their content must never be replaced).
 *
 * Returns { errors, warnings, days: Map<dayNumber, { text?, image?, pdf? }> }
 */
export function validateBundle({ files, oversize, unsupported = new Set() }, campaign, existing) {
  const errors = [];
  const warnings = [];
  const days = new Map();
  const err = (day, field, message) => errors.push({ day, field, message });

  const manifests = findManifest(files, oversize);
  if (manifests.length === 0) {
    err(null, 'manifest', 'manifest.json was not found. Put it at the top of the ZIP, or inside a single top-level folder.');
    return { errors, warnings, days };
  }
  if (manifests.length > 1) {
    err(null, 'manifest', 'More than one manifest.json was found in the ZIP.');
    return { errors, warnings, days };
  }
  if (!files.has(manifests[0])) {
    err(null, 'manifest', `manifest.json is larger than ${LIMITS.manifestBytes / MB} MB.`);
    return { errors, warnings, days };
  }

  let manifest;
  try {
    manifest = JSON.parse(files.get(manifests[0]).toString('utf8').replace(/^\uFEFF/, ''));
  } catch (e) {
    err(null, 'manifest', `manifest.json is not valid JSON (${e.message}).`);
    return { errors, warnings, days };
  }
  if (!manifest || !Array.isArray(manifest.days)) {
    err(null, 'manifest', 'manifest.json must be an object with a "days" array.');
    return { errors, warnings, days };
  }

  const base = manifests[0].includes('/') ? manifests[0].slice(0, manifests[0].lastIndexOf('/') + 1) : '';
  const total = campaign.durationDays;

  const lockState = new Map(existing.map((c) => [c.dayNumber, {
    linkedin: LOCKED_STATUSES.includes(c.linkedin.status),
    github: LOCKED_STATUSES.includes(c.github.status),
  }]));

  // Index manifest entries by day, reporting duplicates and out-of-range days.
  const entries = new Map();
  manifest.days.forEach((e, i) => {
    if (!e || typeof e !== 'object' || !Number.isInteger(e.day)) return err(null, 'manifest', `days[${i}] needs an integer "day".`);
    if (e.day < 1 || e.day > total) return err(e.day, 'manifest', `Day ${e.day} is outside this campaign's ${total} days.`);
    if (entries.has(e.day)) return err(e.day, 'manifest', `Day ${e.day} appears more than once.`);
    entries.set(e.day, e);
  });

  const resolve = (day, field, rel) => {
    if (typeof rel !== 'string' || !rel.trim()) return err(day, field, `No "${field}" path given in the manifest.`), null;
    const clean = path.posix.normalize(norm(rel.trim()));
    if (clean.startsWith('/') || clean === '..' || clean.startsWith('../') || /^[A-Za-z]:/.test(clean)) {
      return err(day, field, `Invalid path "${rel}". Paths must stay inside the ZIP.`), null;
    }
    const full = base + clean;
    if (oversize.has(full)) {
      const limit = field === 'image' ? `${LIMITS.imageBytes / MB} MB` : field === 'pdf' ? `${LIMITS.pdfBytes / MB} MB` : 'the size limit';
      return err(day, field, `"${rel}" is larger than ${limit}.`), null;
    }
    if (unsupported.has(full)) {
      const expected = { text: '.txt', image: '.jpg, .jpeg or .png', pdf: '.pdf' }[field];
      return err(day, field, `"${rel}" has an unsupported file type (expected ${expected}).`), null;
    }
    if (!files.has(full)) return err(day, field, `"${rel}" was not found in the ZIP.`), null;
    return { full, name: path.posix.basename(clean), buffer: files.get(full) };
  };

  const used = new Set([manifests[0]]);

  for (let day = 1; day <= total; day += 1) {
    const lock = lockState.get(day) || { linkedin: false, github: false };
    const entry = entries.get(day);
    const out = {};

    if (!entry) {
      if (!lock.linkedin || !lock.github) err(day, 'manifest', `Day ${day} is missing from the manifest.`);
      continue;
    }

    if (lock.linkedin) {
      if (entry.text || entry.image) warnings.push({ day, message: `Day ${day}: LinkedIn text and image ignored, that post is already published or in progress.` });
    } else {
      const t = resolve(day, 'text', entry.text);
      if (t) {
        used.add(t.full);
        const r = validateText(t.buffer);
        if (r.ok) out.text = r.text;
        else err(day, 'text', `${t.name}: ${r.error}`);
      }
      const im = resolve(day, 'image', entry.image);
      if (im) {
        used.add(im.full);
        const r = validateImage(im.buffer, im.name);
        if (r.ok) out.image = { buffer: im.buffer, name: im.name, ext: r.ext, mime: r.mime };
        else err(day, 'image', `${im.name}: ${r.error}`);
      }
    }

    if (lock.github) {
      if (entry.pdf) warnings.push({ day, message: `Day ${day}: PDF ignored, that file is already published or in progress.` });
    } else {
      const p = resolve(day, 'pdf', entry.pdf);
      if (p) {
        used.add(p.full);
        const r = validatePdf(p.buffer, p.name);
        if (r.ok) out.pdf = { buffer: p.buffer, name: p.name, ext: r.ext, mime: r.mime };
        else err(day, 'pdf', `${p.name}: ${r.error}`);
      }
    }
    days.set(day, out);
  }

  const unused = [...files.keys(), ...unsupported].filter((n) => !used.has(n));
  if (unused.length) warnings.push({ day: null, message: `${unused.length} file(s) in the ZIP are not referenced by the manifest and will be ignored (e.g. ${unused.slice(0, 3).join(', ')}).` });

  return { errors, warnings, days };
}
