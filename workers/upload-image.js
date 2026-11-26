/**
 * Cloudflare Worker — receives image blobs from the admin upload pipeline and
 * writes them to the revizenai-images R2 bucket. Returns the public URL.
 *
 * Bindings required (set in wrangler.toml + dashboard):
 *   IMAGES         — R2 bucket binding
 *   UPLOAD_SECRET  — secret string (set via `wrangler secret put UPLOAD_SECRET`)
 *   R2_PUBLIC_BASE — public bucket base URL, e.g. https://pub-xxx.r2.dev
 *                    (or a custom domain like https://images.revizenai.co.uk)
 */

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

export default {
  async fetch(request, env) {
    // CORS preflight
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS });
    }

    if (request.method !== 'POST') {
      return new Response('Method not allowed', { status: 405, headers: CORS });
    }

    // Shared-secret auth — keeps arbitrary uploads off the bucket.
    const auth = request.headers.get('Authorization') || '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
    if (!env.UPLOAD_SECRET || token !== env.UPLOAD_SECRET) {
      return new Response('Unauthorized', { status: 401, headers: CORS });
    }

    // Accept the image body.
    const contentType = request.headers.get('Content-Type') || 'image/webp';
    const ext = contentType.includes('png') ? 'png'
      : contentType.includes('jpeg') || contentType.includes('jpg') ? 'jpg'
      : 'webp';

    const key = `questions/${crypto.randomUUID()}.${ext}`;
    const body = await request.arrayBuffer();

    if (!body.byteLength) {
      return new Response('Empty body', { status: 400, headers: CORS });
    }

    await env.IMAGES.put(key, body, { httpMetadata: { contentType } });

    const url = `${env.R2_PUBLIC_BASE}/${key}`;
    return new Response(JSON.stringify({ url }), {
      headers: { 'Content-Type': 'application/json', ...CORS },
    });
  },
};
