/**
 * Study sound effects.
 *
 * Synthesised with the Web Audio API rather than shipped as audio files: no
 * bundle weight, no licensing, nothing to 404, and the tones can be tuned by
 * editing numbers. The vocabulary is deliberately tiny — a rise for right, a
 * dull thud for wrong, a little run for finishing — because a sound you hear
 * a hundred times an evening has to stay out of the way.
 *
 * There is deliberately no tick on card flip: it's the one sound that fires on
 * every single card, and feedback was that it just sounds bad. Everything else
 * (correct/wrong/match/complete) fires far less often and stays as designed.
 *
 * The one exception to "no audio files" is the easter egg that can replace the
 * finish sound: a clip is the whole joke, and it only loads when it actually
 * plays.
 *
 * Two rules everything here obeys:
 *  • Nothing is created until the first sound is asked for, since browsers
 *    refuse an AudioContext before a user gesture and would log an error.
 *  • Failure is silent. Audio is a garnish; a locked-down browser or a device
 *    with no output must never take a study session down with it.
 */

let ctx = null;
let enabled = true;
let volume = 0.35;

/** Turn sounds on/off (driven by the user's setting). */
export function setSfxEnabled(on) { enabled = !!on; }
export function isSfxEnabled() { return enabled; }

function audio() {
  if (!enabled) return null;
  try {
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return null;
    if (!ctx) ctx = new Ctor();
    // Autoplay policy can leave the context suspended until a gesture; every
    // call site here is inside one, so resuming is safe and usually a no-op.
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return ctx;
  } catch { return null; }
}

/**
 * One short enveloped tone. The gain ramp matters more than the pitch — a
 * square edge on a sine wave is what makes cheap UI audio sound like a click.
 */
function tone(ac, { freq, start = 0, duration = 0.12, type = 'sine', peak = 1 }) {
  const t0 = ac.currentTime + start;
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.exponentialRampToValueAtTime(Math.max(0.0001, volume * peak), t0 + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
  osc.connect(gain).connect(ac.destination);
  osc.start(t0);
  osc.stop(t0 + duration + 0.02);
}

// Note frequencies, so the runs below read as music rather than magic numbers.
const N = { C5: 523.25, E5: 659.25, G5: 783.99, C6: 1046.5, A3: 220, E3: 164.81 };

const SOUNDS = {
  // Rising major third — the "yes" everyone already recognises.
  correct: (ac) => {
    tone(ac, { freq: N.E5, duration: 0.1 });
    tone(ac, { freq: N.G5, start: 0.075, duration: 0.14 });
  },
  // Low and short. Deliberately not harsh: getting one wrong is the entire
  // point of revision, and a punishing buzz makes people stop.
  wrong: (ac) => {
    tone(ac, { freq: N.A3, duration: 0.14, type: 'triangle', peak: 0.8 });
    tone(ac, { freq: N.E3, start: 0.06, duration: 0.16, type: 'triangle', peak: 0.6 });
  },
  // A pair, for clearing a match.
  match: (ac) => {
    tone(ac, { freq: N.G5, duration: 0.07, peak: 0.7 });
    tone(ac, { freq: N.C6, start: 0.05, duration: 0.1, peak: 0.7 });
  },
  // Finishing a session: a proper little arpeggio, once, as a reward.
  complete: (ac) => {
    tone(ac, { freq: N.C5, duration: 0.12 });
    tone(ac, { freq: N.E5, start: 0.09, duration: 0.12 });
    tone(ac, { freq: N.G5, start: 0.18, duration: 0.14 });
    tone(ac, { freq: N.C6, start: 0.27, duration: 0.3 });
  },
};

// ── The easter egg ───────────────────────────────────────────────────────────
// Finishing a session plays the little arpeggio, except one time in ten, and
// always when the run was flawless, when this plays instead. Rare enough to
// stay funny, earned often enough to be worth chasing.
const EGG = { url: '/sfx/gg.mp3', chance: 0.1, fadeSeconds: 1 };
let eggBuffer = null;

/** Should the egg replace the finish sound this time? Pure, so it's testable. */
export function shouldPlayEgg(perfect, rand = Math.random()) {
  return perfect === true || rand < EGG.chance;
}

/** Fetch + decode once, on the first time the egg is actually due. */
function loadEgg(ac) {
  if (!eggBuffer) {
    eggBuffer = fetch(EGG.url)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
      .then((b) => ac.decodeAudioData(b))
      .catch(() => null); // a missing or unplayable file just means no egg
  }
  return eggBuffer;
}

/** Play the clip, fading the last second so it ends rather than stops. */
async function playEgg(ac) {
  const buf = await loadEgg(ac);
  if (!buf || !enabled) return false;
  const src = ac.createBufferSource();
  const gain = ac.createGain();
  src.buffer = buf;
  const t0 = ac.currentTime;
  const end = t0 + buf.duration;
  // A recording needs more gain than the synth tones to sit at the same level.
  const level = Math.min(0.9, volume * 2);
  const fade = Math.min(EGG.fadeSeconds, buf.duration / 3);
  gain.gain.setValueAtTime(level, t0);
  gain.gain.setValueAtTime(level, Math.max(t0, end - fade));
  gain.gain.linearRampToValueAtTime(0.0001, end);
  src.connect(gain).connect(ac.destination);
  src.start(t0);
  src.stop(end + 0.05);
  return true;
}

/**
 * Play a named effect. Unknown names, muted users and dead audio all no-op.
 *
 * `playSfx('complete', { perfect: true })` says the session was flawless, which
 * is what makes the egg certain rather than one in ten.
 */
export function playSfx(name, opts = {}) {
  const make = SOUNDS[name];
  if (!make) return;
  const ac = audio();
  if (!ac) return;
  try {
    if (name === 'complete' && shouldPlayEgg(opts.perfect)) {
      // If the clip can't be loaded or played, fall back to the arpeggio so
      // finishing still sounds like finishing.
      playEgg(ac).then((played) => { if (!played) make(ac); }).catch(() => make(ac));
      return;
    }
    make(ac);
  } catch { /* audio is a garnish, never break study over it */ }
}
