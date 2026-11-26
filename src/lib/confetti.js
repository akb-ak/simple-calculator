/**
 * Thin wrappers around canvas-confetti for in-app celebrations.
 * sparkBurst  — small burst for a single correct answer / matched pair.
 * confettiScore(pct) — scales from a gentle shower (50 %) up to dual-cannon (100 %).
 */
import confetti from 'canvas-confetti';

const PALETTE = ['#C6F432', '#48E5F2', '#FF5CE1', '#FFA62E', '#4DF2A6', '#FF4D5E'];

/** Small celebratory burst — good for per-answer "correct!" moments. */
export function sparkBurst(originX = 0.5, originY = 0.65) {
  confetti({
    particleCount: 35,
    spread: 65,
    startVelocity: 28,
    decay: 0.88,
    ticks: 90,
    origin: { x: originX, y: originY },
    colors: PALETTE,
  });
}

/** Fire-coloured burst for streak celebrations. */
export function streakBurst() {
  const FIRE = ['#FF6D00', '#FF9100', '#FFC400', '#FFD740', '#F4511E'];
  const shared = { spread: 70, startVelocity: 42, ticks: 120, colors: FIRE };
  confetti({ ...shared, particleCount: 70, angle: 60, origin: { x: 0, y: 0.7 } });
  confetti({ ...shared, particleCount: 70, angle: 120, origin: { x: 1, y: 0.7 } });
  confetti({ ...shared, particleCount: 50, spread: 100, origin: { x: 0.5, y: 0.4 } });
}

/**
 * End-of-session celebration scaled to score percentage (0–1).
 * < 0.5  → nothing (no need to rub it in)
 * 0.5–0.79 → gentle centre shower
 * 0.8–0.99 → bigger shower
 * 1.0    → dual side-cannons
 */
export function confettiScore(pct) {
  if (pct >= 1) {
    // Perfect score — cannons from both sides
    const shared = { particleCount: 90, spread: 60, startVelocity: 45, colors: PALETTE };
    confetti({ ...shared, angle: 60,  origin: { x: 0,   y: 0.65 } });
    confetti({ ...shared, angle: 120, origin: { x: 1,   y: 0.65 } });
  } else if (pct >= 0.8) {
    confetti({ particleCount: 70, spread: 80, startVelocity: 38, origin: { x: 0.5, y: 0.65 }, colors: PALETTE });
  } else if (pct >= 0.5) {
    confetti({ particleCount: 40, spread: 55, startVelocity: 28, origin: { x: 0.5, y: 0.65 }, colors: PALETTE });
  }
}
