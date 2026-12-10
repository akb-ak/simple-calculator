import { useEffect, useMemo, useState } from 'react';
import {
  Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle,
  Alert, Stack, Typography, FormControlLabel, ToggleButton, ToggleButtonGroup,
  List, ListItemButton, ListItemText, Radio,
} from '@mui/material';
import { useAuth } from '../contexts/AuthContext.jsx';
import { watchFriendships, watchProfiles, cachedProfile } from '../lib/social.js';
import { watchBlockedUids, cachedBlockedUids } from '../lib/blocks.js';
import { watchMyGroups, cachedGroups } from '../lib/groups.js';
import { shareableCards, shareDeck } from '../lib/sharedDecks.js';

/**
 * Share one of a subject's user-created flashcard decks (unit) with the
 * signed-in student's friends, or with one of their groups (plan So5, group
 * sharing added after the friend-scoped version shipped 3 Dec 2026). Either
 * way the recipient list is snapshotted at share time — a group picked here
 * shares with its *current* members only, same as a friend list; someone who
 * joins the group afterwards doesn't retroactively get it, the same
 * limitation the friend-scoped version already has for a new friend.
 *
 * Friends who are blocked (either direction) never appear here, and a
 * group's blocked members are filtered out of its recipient list the same
 * way Groups.jsx filters them from a group's visible member list.
 */
export default function ShareDeckDialog({ open, onClose, subject, unit }) {
  const { user } = useAuth();
  const me = user?.uid;
  const myName = user?.displayName || user?.email?.split('@')[0] || 'Someone';

  const [mode, setMode] = useState('friends'); // 'friends' | 'group'
  const [friendships, setFriendships] = useState([]);
  const [groups, setGroups] = useState(() => cachedGroups(me) || []);
  const [blockedUids, setBlockedUids] = useState(() => cachedBlockedUids(me) || new Set());
  const [profiles, setProfiles] = useState({});
  const [picked, setPicked] = useState(() => new Set());
  const [pickedGroupId, setPickedGroupId] = useState(null);
  const [state, setState] = useState(null); // { busy|done|error, message, count }

  useEffect(() => {
    if (!open || !me) return undefined;
    return watchFriendships(me, setFriendships);
  }, [open, me]);
  useEffect(() => {
    if (!open || !me) return undefined;
    return watchMyGroups(me, setGroups);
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

  // Default every friend selected, and nothing else, whenever the dialog opens fresh.
  useEffect(() => {
    if (open) { setMode('friends'); setPicked(new Set(friends)); setPickedGroupId(null); setState(null); }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = (uid) => setPicked((prev) => {
    const next = new Set(prev);
    next.has(uid) ? next.delete(uid) : next.add(uid);
    return next;
  });

  const cards = useMemo(() => shareableCards(unit?.cards), [unit]);

  const pickedGroup = useMemo(
    () => groups.find((g) => g.id === pickedGroupId) || null,
    [groups, pickedGroupId]);
  const pickedGroupRecipients = useMemo(() => {
    if (!pickedGroup) return [];
    return (pickedGroup.memberUids || []).filter((uid) => uid !== me && !blockedUids.has(uid));
  }, [pickedGroup, blockedUids, me]);

  const share = async () => {
    const recipientUids = mode === 'group' ? pickedGroupRecipients : [...picked];
    if (!recipientUids.length) {
      setState({ error: mode === 'group' ? 'Pick a group with other members in it.' : 'Pick at least one friend.' });
      return;
    }
    setState({ busy: true });
    try {
      const res = await shareDeck({
        subject: subject?.name, level: subject?.level, topic: unit?.unit,
        cards, friendUids: recipientUids, ownerName: myName,
      });
      setState({ done: true, count: res?.recipientCount ?? recipientUids.length });
    } catch (e) {
      setState({ error: e?.message || 'Could not share this deck. Try again.' });
    }
  };

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>Share &ldquo;{unit?.unit}&rdquo;</DialogTitle>
      <DialogContent>
        {state?.done ? (
          <Alert severity="success">
            Shared with {state.count} student{state.count === 1 ? '' : 's'}. They&apos;ll see it
            next time they open that subject&apos;s Cards tab.
          </Alert>
        ) : (
          <>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              {cards.length} card{cards.length === 1 ? '' : 's'} will be copied and shared — editing
              or deleting your own cards afterwards won&apos;t change what&apos;s shared. Recipients can
              report it, and three reports hide it until it&apos;s reviewed.
            </Typography>

            {!!groups.length && (
              <ToggleButtonGroup exclusive size="small" value={mode} sx={{ mb: 2 }}
                onChange={(_, v) => v && setMode(v)}>
                <ToggleButton value="friends">Friends</ToggleButton>
                <ToggleButton value="group">A group</ToggleButton>
              </ToggleButtonGroup>
            )}

            {mode === 'group' ? (
              !groups.length ? (
                <Alert severity="info">Join or create a group first to share a deck with one.</Alert>
              ) : (
                <List dense disablePadding>
                  {groups.map((g) => (
                    <ListItemButton key={g.id} onClick={() => setPickedGroupId(g.id)}
                      selected={pickedGroupId === g.id} sx={{ borderRadius: 1 }}>
                      <Radio checked={pickedGroupId === g.id} size="small" sx={{ mr: 1 }} />
                      <ListItemText primary={g.name}
                        secondary={`${(g.memberUids || []).length} member${(g.memberUids || []).length === 1 ? '' : 's'}`} />
                    </ListItemButton>
                  ))}
                </List>
              )
            ) : !friends.length ? (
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
          <Button variant="contained"
            disabled={(mode === 'group' ? !pickedGroupRecipients.length : !friends.length) || state?.busy}
            onClick={share}>
            {state?.busy ? 'Sharing…' : 'Share'}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
