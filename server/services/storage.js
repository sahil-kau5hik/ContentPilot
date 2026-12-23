import { createClient } from '@supabase/supabase-js';
import { AppError } from '../utils/AppError.js';

/**
 * Storage provider interface:
 *   upload(path, buffer, contentType) -> publicUrl
 *   remove(paths[])                   -> void (best effort)
 *   download(path)                    -> Buffer
 */
export function createSupabaseStorage({ url, serviceKey, bucket, fetchImpl }) {
  const client = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    ...(fetchImpl ? { global: { fetch: fetchImpl } } : {}),
  });
  const files = () => client.storage.from(bucket);

  return {
    async upload(path, buffer, contentType) {
      const { error } = await files().upload(path, buffer, { contentType, upsert: false });
      if (error) throw new AppError(`File storage failed: ${error.message}`, 502);
      return files().getPublicUrl(path).data.publicUrl;
    },
    async download(path) {
      const { data, error } = await files().download(path);
      if (error || !data) throw new AppError(`Could not read the stored file: ${error?.message || 'not found'}`, 502);
      return Buffer.from(await data.arrayBuffer());
    },
    async remove(paths) {
      if (!paths.length) return;
      const { error } = await files().remove(paths);
      if (error) console.error('Storage cleanup failed:', error.message); // orphaned files are harmless
    },
  };
}

let provider = null;

// Tests inject an in-memory provider here.
export function setStorage(p) {
  provider = p;
}

export function getStorage() {
  if (provider) return provider;
  const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_BUCKET } = process.env;
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    throw new AppError('File storage is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY on the server.', 503);
  }
  provider = createSupabaseStorage({ url: SUPABASE_URL, serviceKey: SUPABASE_SERVICE_ROLE_KEY, bucket: SUPABASE_BUCKET || 'contentpilot' });
  return provider;
}
