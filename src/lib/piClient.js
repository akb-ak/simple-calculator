/**
 * Thin HTTP client for the Pi REST API.
 * Attaches the current user's Firebase ID token to every request so the Pi
 * can verify identity without a separate session mechanism.
 *
 * Set VITE_PI_URL in .env to the Pi's public base URL (no trailing slash),
 * e.g. https://revizenai-pi.cfargotunnel.com  or  http://192.168.1.xx:8787
 */
import { getIdToken } from 'firebase/auth';
import { auth } from '../firebase.js';

const BASE = (import.meta.env.VITE_PI_URL || '').replace(/\/$/, '');

/**
 * Base URL + auth headers, exposed for callers that need the raw Response
 * rather than req()'s throw-on-error behaviour — the AI proxy retries on 429
 * and falls back between models, so it must see status codes itself.
 */
export const piBase = () => BASE;
export async function piAuthHeaders() { return authHeaders(); }

async function authHeaders() {
  const token = await getIdToken(auth.currentUser);
  return {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };
}

async function req(method, path, body) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  let res;
  try {
    res = await fetch(`${BASE}/api/v1${path}`, {
      method,
      headers: await authHeaders(),
      body: body != null ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
  } catch (e) {
    if (e.name === 'AbortError') throw new Error(`Pi API ${method} ${path} → timed out after 15s`);
    throw e;
  } finally {
    clearTimeout(timeout);
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Pi API ${method} ${path} → ${res.status}: ${text}`);
  }
  return res.json();
}

export const piGet    = (path)        => req('GET',    path);
export const piPost   = (path, body)  => req('POST',   path, body);
export const piPut    = (path, body)  => req('PUT',    path, body);
export const piDelete = (path, body)  => req('DELETE', path, body);
