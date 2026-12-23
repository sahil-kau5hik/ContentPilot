import path from 'node:path';
import yauzl from 'yauzl';
import { AppError } from '../utils/AppError.js';
import { LIMITS } from './limits.js';

const IGNORED = (name) => name.startsWith('__MACOSX/') || name.split('/').pop() === '.DS_Store' || name.split('/').pop() === 'Thumbs.db';

// Per-file read limit by extension. Files of other types are never read into memory.
function limitFor(name) {
  const ext = path.extname(name).toLowerCase();
  if (ext === '.jpg' || ext === '.jpeg' || ext === '.png') return LIMITS.imageBytes;
  if (ext === '.pdf') return LIMITS.pdfBytes;
  if (ext === '.txt') return LIMITS.textBytes;
  if (ext === '.json') return LIMITS.manifestBytes;
  return 0;
}

/**
 * Reads an uploaded ZIP fully in memory with hard limits on entry count, per-file size
 * and total extracted size, measured on the bytes actually inflated (not the sizes the
 * archive claims). Resolves { files: Map<name, Buffer>, oversize: Set<name>, unsupported: Set<name> }.
 */
export function readZip(buffer) {
  return new Promise((resolve, reject) => {
    const fail = (msg) => reject(new AppError(msg, 422));

    yauzl.fromBuffer(buffer, { lazyEntries: true }, (err, zip) => {
      if (err) return fail('That file is not a valid ZIP archive, or it contains unsafe file paths');
      if (zip.entryCount > LIMITS.maxEntries) {
        zip.close();
        return fail(`ZIP contains too many files (${zip.entryCount}; limit ${LIMITS.maxEntries})`);
      }

      const files = new Map();
      const oversize = new Set();
      const unsupported = new Set(); // present in the ZIP but of a type we never read
      let total = 0;
      let finished = false;
      const abort = (msg) => {
        if (finished) return;
        finished = true;
        zip.close();
        fail(msg);
      };

      zip.on('error', () => abort('The ZIP file is corrupt or contains unsafe file paths'));
      zip.on('end', () => !finished && ((finished = true), resolve({ files, oversize, unsupported })));

      zip.on('entry', (entry) => {
        const name = entry.fileName.replace(/\\/g, '/');
        const limit = limitFor(name);
        if (name.endsWith('/') || IGNORED(name)) return zip.readEntry();
        if (limit === 0) {
          unsupported.add(name);
          return zip.readEntry();
        }
        if (entry.isEncrypted()) return abort('Password-protected ZIP files are not supported');

        zip.openReadStream(entry, (e, stream) => {
          if (e) return abort('The ZIP file is corrupt');
          const chunks = [];
          let size = 0;
          let tooBig = false;
          stream.on('data', (chunk) => {
            if (tooBig || finished) return;
            size += chunk.length;
            total += chunk.length;
            if (total > LIMITS.totalBytes) return stream.destroy(new Error('total'));
            if (size > limit) {
              tooBig = true;
              chunks.length = 0;
              return stream.destroy();
            }
            chunks.push(chunk);
          });
          stream.on('error', (se) => {
            if (se.message === 'total') abort(`ZIP contents are larger than ${LIMITS.totalBytes / 1024 / 1024} MB when extracted`);
            else abort('The ZIP file is corrupt');
          });
          stream.on('close', () => {
            if (finished) return;
            if (tooBig) oversize.add(name);
            else if (size <= limit) files.set(name, Buffer.concat(chunks));
            zip.readEntry();
          });
        });
      });
      zip.readEntry();
    });
  });
}
