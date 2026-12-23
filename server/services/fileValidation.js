import path from 'node:path';
import { LIMITS } from './limits.js';

const MB = 1024 * 1024;
const JPEG = Buffer.from([0xff, 0xd8, 0xff]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PDF = Buffer.from('%PDF-');

const startsWith = (buf, sig) => buf.length >= sig.length && buf.subarray(0, sig.length).equals(sig);

// Each validator returns { ok: true, ...info } or { ok: false, error }.
// Types are checked by file signature as well as extension, so a renamed file is rejected.
export function validateImage(buffer, filename) {
  const ext = path.extname(filename).toLowerCase();
  if (!['.jpg', '.jpeg', '.png'].includes(ext)) return { ok: false, error: `Image must be .jpg, .jpeg or .png (got "${ext || 'no extension'}")` };
  if (!buffer.length) return { ok: false, error: 'Image file is empty' };
  if (buffer.length > LIMITS.imageBytes) return { ok: false, error: `Image is larger than ${LIMITS.imageBytes / MB} MB` };
  const isPng = ext === '.png';
  if (!startsWith(buffer, isPng ? PNG : JPEG)) return { ok: false, error: `File content is not a valid ${isPng ? 'PNG' : 'JPEG'} image` };
  return { ok: true, ext: isPng ? '.png' : '.jpg', mime: isPng ? 'image/png' : 'image/jpeg' };
}

export function validatePdf(buffer, filename) {
  if (path.extname(filename).toLowerCase() !== '.pdf') return { ok: false, error: 'PDF file must have a .pdf extension' };
  if (!buffer.length) return { ok: false, error: 'PDF file is empty' };
  if (buffer.length > LIMITS.pdfBytes) return { ok: false, error: `PDF is larger than ${LIMITS.pdfBytes / MB} MB` };
  if (!startsWith(buffer, PDF)) return { ok: false, error: 'File content is not a valid PDF' };
  return { ok: true, ext: '.pdf', mime: 'application/pdf' };
}

export function validateText(buffer) {
  if (buffer.length > LIMITS.textBytes) return { ok: false, error: 'Text file is too large' };
  if (buffer.includes(0)) return { ok: false, error: 'Text file looks binary, expected plain UTF-8 text' };
  const text = buffer.toString('utf8').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  if (!text) return { ok: false, error: 'Text file is empty' };
  if (text.length > LIMITS.textChars) return { ok: false, error: `Text is ${text.length} characters; LinkedIn posts are limited to ${LIMITS.textChars}` };
  return { ok: true, text };
}

// Safe display/commit name: no directories, only plain characters.
export function safeName(filename, fallback) {
  const base = path.basename(String(filename || '').replace(/\\/g, '/'));
  const clean = base.replace(/[^A-Za-z0-9._-]/g, '_').replace(/^\.+/, '').slice(0, 100);
  return clean || fallback;
}
