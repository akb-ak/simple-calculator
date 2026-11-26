/**
 * Recovering from a stale tab after a deploy.
 *
 * The site auto-deploys on every push, and each build gives its files new
 * names. A tab left open still asks for the old ones, so the first page a
 * student opens after a deploy fails to load and they get the crash screen
 * ("error loading dynamically imported module: …/Timetable-C0GrbnIz.js"),
 * which is neither their fault nor anything they can fix.
 *
 * The answer is to reload once: the fresh page asks for the new files. Once,
 * and only once per build, because if the file is genuinely missing (a broken
 * deploy) a reload loop would be far worse than an honest error screen.
 */
const KEY = 'rv_stale_reload_at';
const COOLDOWN_MS = 60_000;

const PATTERNS = [
  /error loading dynamically imported module/i,
  /failed to fetch dynamically imported module/i,
  /importing a module script failed/i,
  /'text\/html' is not a valid JavaScript MIME type/i,
  /ChunkLoadError/i,
  /Loading chunk \d+ failed/i,
  // React.lazy's own error when the chunk it was waiting on never resolved:
  // Firefox says "can't access property "default", e._result is undefined",
  // Chrome says "Cannot read properties of undefined (reading 'default')".
  /can't access property "default"/i,
  /cannot read propert(?:y|ies) of undefined \(reading 'default'\)/i,
  /_result is undefined/i,
];

/** Is this the browser failing to fetch a build file, rather than a real bug? */
export function isStaleBuildError(error) {
  const text = `${error?.name || ''} ${error?.message || ''}`;
  return PATTERNS.some((re) => re.test(text));
}

/**
 * Reload, unless we already did in the last minute. Returns true if a reload
 * was started, false if we've just tried one (so the caller shows the error).
 * `now`, `storage` and `reload` are injectable for the tests.
 */
export function reloadForNewBuild({
  now = Date.now(),
  storage = typeof sessionStorage !== 'undefined' ? sessionStorage : null,
  reload = () => { if (typeof window !== 'undefined') window.location.reload(); },
} = {}) {
  try {
    const last = Number(storage?.getItem(KEY) || 0);
    if (last && now - last < COOLDOWN_MS) return false;
    storage?.setItem(KEY, String(now));
  } catch { /* private mode: still worth one reload */ }
  // Recovering must never replace the error it was recovering from: a caller
  // that can't reload still needs to report why the page failed to load.
  try { reload(); } catch { return false; }
  return true;
}
