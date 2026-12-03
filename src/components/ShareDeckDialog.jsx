import { useEffect, useMemo, useState } from 'react';
import {
  Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle,
  Alert, Stack, Typography, FormControlLabel,
} from '@mui/material';
import { useAuth } from '../contexts/AuthContext.jsx';
import { watchFriendships, watchProfiles, cachedProfile } from '../lib/social.js';
import { watchBlockedUids, cachedBlockedUids } from '../lib/blocks.js';
import { shareableCards, shareDeck } from '../lib/sharedDecks.js';

/**
 * Share one of a subject's user-created flashcard decks (unit) with the
 * signed-in student's friends (plan So5). Friends who are blocked (either
 * direction) never appear here — same rule Friends.jsx applies to its own
 * list, kept bidirectional for display even though the rules side of it
 * only takes effect once a human deploys them.
 */
export default function ShareDeckDialog({ open, onClose, subject, unit }) {
  const { user } = useAuth();
  const me = user?.uid;
  const myName = user?.displayName || user?.email?.split('@')[0] || 'Someone';

  const [friendships, setFriendships] = useState([]);
  const [blockedUids, setBlockedUids] = useState(() => cachedBlockedUids(me) || new Set());
  const [profiles, setProfiles] = useState({});
  const [picked, setPicked] = useState(() => new Set());
  const [state, setState] = useState(null); // { busy|done|error, message, count }

  useEffect(() => {
    if (!open || !me) return undefined;
    return watchFriendships(me, setFriendships);
  }, [open, me]);
  useEffect(() => {
    if (!open || !me) return undefined;
    return watchBlockedUids(me, setBlockedUids);
  }, [open, me]);

  const friends = useMemo(() => {
    if (!me) return [];
    return friendships
      .filter((f) => f.status === 'accepted')
      .map((f) => f.users.find((u) => u !== me))
      .filter((uid) => uid && !blockedUids.has(uid));
  }, [friendships, blockedUids, me]);

  useEffect(() => {
    if (!open) return undefined;
    return watchProfiles(friends, setProfiles);
  }, [open, friends.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps

  // Default every friend selected whenever the dialog opens fresh.
  useEffect(() => {
    if (open) { setPicked(new Set(friends)); setState(null); }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = (uid) => setPicked((prev) => {
    const next = new Set(prev);
    next.has(uid) ? next.delete(uid) : next.add(uid);
    return next;
  });

  const cards = useMemo(() => shareableCards(unit?.cards), [unit]);

  const share = async () => {
    if (!picked.size) { setState({ error: 'Pick at least one friend.' }); return; }
    setState({ busy: true });
    try {
      const res = await shareDeck({
        subject: subject?.name, level: subject?.level, topic: unit?.unit,
        cards, friendUids: [...picked], ownerName: myName,
      });
      setState({ done: true, count: res?.recipientCount ?? picked.size });
    } catch (e) {
      setState({ error: e?.message || 'Could not share this deck. Try again.' });
    }
  };

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>Share &ldquo;{unit?.unit}&rdquo; with friends</DialogTitle>
      <DialogContent>
        {state?.done ? (
          <Alert severity="success">
            Shared with {state.count} friend{state.count === 1 ? '' : 's'}. They&apos;ll see it
            next time they open Shared decks.
          </Alert>
        ) : (
          <>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              {cards.length} card{cards.length === 1 ? '' : 's'} will be copied and shared — editing
              or deleting your own cards afterwards won&apos;t change what&apos;s shared. Friends can
              report it, and three reports hide it until it&apos;s reviewed.
            </Typography>
            {!friends.length ? (
              <Alert severity="info">Add a friend first (Crew) to share a deck with them.</Alert>
            ) : (
              <Stack spacing={0.5}>
                {friends.map((uid) => {
                  const p = profiles[uid] || cachedProfile(uid) || {};
                  return (
                    <FormControlLabel key={uid}
                      control={<Checkbox checked={picked.has(uid)} onChange={() => toggle(uid)} />}
                      label={p.name || 'Student'} />
                  );
                })}
              </Stack>
            )}
            {state?.error && <Alert severity="error" sx={{ mt: 2 }}>{state.error}</Alert>}
          </>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{state?.done ? 'Close' : 'Cancel'}</Button>
        {!state?.done && (
          <Button variant="contained" disabled={!friends.length || state?.busy} onClick={share}>
            {state?.busy ? 'Sharing…' : 'Share'}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
