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

/**
 * A Pi API error, tagged so callers can tell "never arrived" from "arrived and
 * was refused" — the same `e.status = 0` convention ai.js already uses.
 *
 * `retryable` is the question writeOutbox.js needs answered: is this worth
 * sending again later? Status 0 means nothing reached the Pi at all (it is
 * off, the Cloudflare tunnel is down, the device is offline, or the request
 * timed out), and 5xx means it arrived and the far end failed — both of which
 * succeed on their own once the Pi is back. A 4xx is the request itself being
 * wrong, so queuing it would retry forever; 408 and 429 are the exceptions,
 * since those are explicitly "try again".
 *
 * Message formats are unchanged: reviewLogClient.js matches on `→ 404`.
 */
function piError(message, status, cause) {
  const e = new Error(message);
  e.status = status;
  e.retryable = status === 0 || status >= 500 || status === 408 || status === 429;
  if (cause) e.cause = cause;
  return e;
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
    if (e.name === 'AbortError') {
      throw piError(`Pi API ${method} ${path} → timed out after 15s`, 0, e);
    }
    // A rejected fetch is "Failed to fetch" in Chrome and "Load failed" in
    // Safari — both were landing in the crash log raw, saying nothing about
    // the Pi being unreachable. Wrap it so the report names the cause.
    throw piError(`Pi API ${method} ${path} → unreachable: ${e.message}`, 0, e);
  } finally {
    clearTimeout(timeout);
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw piError(`Pi API ${method} ${path} → ${res.status}: ${text}`, res.status);
  }
  return res.json();
}

export const piGet    = (path)        => req('GET',    path);
export const piPost   = (path, body)  => req('POST',   path, body);
export const piPut    = (path, body)  => req('PUT',    path, body);
export const piDelete = (path, body)  => req('DELETE', path, body);
