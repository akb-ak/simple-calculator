import { createContext, useContext, useEffect, useState, useCallback } from 'react';

const GuidedSessionContext = createContext(null);

// A run survives a refresh (students do reload mid-session, and losing the plan
// they pressed one button for is exactly the friction this is meant to remove),
// but not a new tab or a closed browser — tomorrow deserves a fresh plan.
const KEY = 'revizenai.guidedSession';

function restore() {
  try {
    const raw = sessionStorage.getItem(KEY);
    const s = raw ? JSON.parse(raw) : null;
    return s?.steps?.length ? s : null;
  } catch { return null; }
}

/**
 * Tracks an in-progress "Start today" smart mix. The steps are executed by the
 * /session runner, which reads the current one from here; keeping the cursor in
 * context (rather than in the runner) means a student who wanders off to look
 * something up comes back to the same place.
 */
export function GuidedSessionProvider({ children }) {
  const [session, setSession] = useState(restore); // { steps, index } | null

  useEffect(() => {
    try {
      if (session) sessionStorage.setItem(KEY, JSON.stringify(session));
      else sessionStorage.removeItem(KEY);
    } catch { /* private mode / quota, the run just won't survive a refresh */ }
  }, [session]);

  // `index` lets Today drop straight into the step the student tapped, rather
  // than always replaying the plan from the top.
  const start = useCallback((steps, index = 0) => {
    if (!steps?.length) return;
    setSession({ steps, index: Math.min(Math.max(0, index), steps.length - 1) });
  }, []);

  const advance = useCallback(() => {
    setSession((s) => {
      if (!s) return s;
      const index = s.index + 1;
      return index < s.steps.length ? { ...s, index } : null;
    });
  }, []);

  const stop = useCallback(() => setSession(null), []);

  return (
    <GuidedSessionContext.Provider value={{ session, start, advance, stop }}>
      {children}
    </GuidedSessionContext.Provider>
  );
}

export function useGuidedSession() {
  return useContext(GuidedSessionContext);
}
