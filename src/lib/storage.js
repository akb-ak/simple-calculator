/**
 * Image upload client — sends a Blob to the Cloudflare Worker which writes it
 * to R2 and returns the public URL.
 *
 * Required .env vars:
 *   VITE_R2_WORKER_URL    — deployed Worker URL, e.g. https://revizenai-image-upload.workers.dev
 *   VITE_R2_UPLOAD_SECRET — matches the Worker's UPLOAD_SECRET binding
 */

const WORKER_URL = import.meta.env.VITE_R2_WORKER_URL || '';
const SECRET     = import.meta.env.VITE_R2_UPLOAD_SECRET || '';

/** True when the R2 Worker is configured in .env */
export const storageConfigured = () => !!WORKER_URL;

/**
 * Upload an image Blob to R2 via the Worker.
 * @param {Blob} blob
 * @returns {Promise<string>} Public URL of the stored image
 */
export async function uploadQuestionImage(blob) {
  if (!WORKER_URL) throw new Error('VITE_R2_WORKER_URL is not set in .env');
  const res = await fetch(WORKER_URL, {
    method: 'POST',
    headers: {
      'Content-Type': blob.type || 'image/webp',
      'Authorization': `Bearer ${SECRET}`,
    },
    body: blob,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => res.statusText);
    throw new Error(`Image upload failed (${res.status}): ${text}`);
  }
  const { url } = await res.json();
  return url;
}
