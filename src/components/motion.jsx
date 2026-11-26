import { useEffect, useRef, useState } from 'react';
import * as motion from 'motion/react-client';
import { Box } from '@mui/material';

/**
 * Shared motion primitives.
 *
 * The brief was "make it feel like Duolingo". What actually makes that app feel
 * alive isn't its roundness — it's the feedback loop: everything you touch
 * responds, every number moves rather than jumping, and progress is celebrated
 * the moment it happens. So this is motion and reward layered onto the console
 * identity, not a re-skin of it.
 *
 * Everything here inherits the root MotionConfig's reducedMotion="user", so a
 * student who has asked their OS for less movement gets the static version for
 * free — no per-component checks.
 */

// One spring, used everywhere, so every press in the app feels like the same
// object. Stiff and well-damped: quick, no wobble.
export const PRESS_SPRING = { type: 'spring', stiffness: 520, damping: 32, mass: 0.7 };

/**
 * Anything tappable. Presses in and lifts slightly on hover, which is most of
 * what makes an interface feel physical rather than painted on.
 */
export function Pressable({ children, scale = 0.97, lift = -2, sx, ...rest }) {
  return (
    <Box component={motion.div}
      whileTap={{ scale }}
      whileHover={{ y: lift }}
      transition={PRESS_SPRING}
      sx={sx}
      {...rest}>
      {children}
    </Box>
  );
}

/**
 * A number that rolls to its new value instead of snapping.
 *
 * Deliberately skips the animation on first paint — counting up from zero every
 * time a page mounts is the thing that makes dashboards feel fake. It only
 * animates a real change, which is exactly when it means something.
 */
export function CountUp({ value, duration = 600, format = (n) => n.toLocaleString() }) {
  const target = Number(value) || 0;
  const [shown, setShown] = useState(target);
  const prev = useRef(target);
  const frame = useRef(0);

  useEffect(() => {
    const from = prev.current;
    prev.current = target;
    if (from === target) return undefined;

    // A big jump (first real load after cached data arrives) would be a long
    // meaningless scroll of digits — snap those.
    if (Math.abs(target - from) > Math.max(500, Math.abs(from) * 2)) {
      setShown(target);
      return undefined;
    }

    const started = performance.now();
    const tick = (now) => {
      const t = Math.min(1, (now - started) / duration);
      const eased = 1 - (1 - t) ** 3; // ease-out cubic
      setShown(Math.round(from + (target - from) * eased));
      if (t < 1) frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame.current);
  }, [target, duration]);

  return <>{format(shown)}</>;
}

/**
 * Scale-in for something that has just become true — an earned badge, a "goal
 * met" pill. A slight overshoot reads as arrival rather than a fade.
 */
export function Pop({ children, delay = 0, sx, ...rest }) {
  return (
    <Box component={motion.div}
      initial={{ scale: 0.6, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      transition={{ type: 'spring', stiffness: 420, damping: 18, delay }}
      sx={sx}
      {...rest}>
      {children}
    </Box>
  );
}

/**
 * A slow heartbeat for something live — the streak counter on a day you've
 * already studied. Quiet enough to sit in a top bar without nagging.
 */
export function Pulse({ children, active = true, sx, ...rest }) {
  return (
    <Box component={motion.div}
      animate={active ? { scale: [1, 1.06, 1] } : { scale: 1 }}
      transition={active ? { duration: 2.4, repeat: Infinity, ease: 'easeInOut' } : undefined}
      sx={sx}
      {...rest}>
      {children}
    </Box>
  );
}

/**
 * Staggered entrance for a list. Capped so a long list still appears promptly —
 * an animation the user is waiting on has stopped being decoration.
 */
export const listItemMotion = (i, cap = 6) => ({
  initial: { opacity: 0, y: 8 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.22, delay: Math.min(i, cap) * 0.035, ease: [0.22, 1, 0.36, 1] },
});
