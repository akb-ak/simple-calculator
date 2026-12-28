import { useCallback, useEffect, useMemo, useState } from 'react';
import dayjs from 'dayjs';
import { useNavigate } from 'react-router-dom';
import {
  Box, Card, CardContent, Typography, Stack, Button, TextField, Avatar, IconButton, Chip, Divider, Alert, Tooltip, Dialog, DialogTitle, DialogContent, DialogActions, Menu, MenuItem, Snackbar, Badge,
} from '@mui/material';
import PersonAddAlt1Icon from '@mui/icons-material/PersonAddAlt1';
import UsernameCard from '../components/UsernameCard.jsx';
import { CountUp, Pop } from '../components/motion.jsx';
import CheckIcon from '@mui/icons-material/Check';
import CloseIcon from '@mui/icons-material/Close';
import LocalFireDepartmentIcon from '@mui/icons-material/LocalFireDepartment';
import EmojiEventsIcon from '@mui/icons-material/EmojiEvents';
import SendIcon from '@mui/icons-material/Send';
import NotificationsActiveIcon from '@mui/icons-material/NotificationsActive';
import SportsScoreIcon from '@mui/icons-material/SportsScore';
import MoreVertIcon from '@mui/icons-material/MoreVert';
import BlockIcon from '@mui/icons-material/Block';
import OutlinedFlagIcon from '@mui/icons-material/OutlinedFlag';
import { useData } from '../contexts/DataContext.jsx';
import { useAuth } from '../contexts/AuthContext.jsx';
import {
  watchFriendships, watchProfile, watchProfiles, findProfileByHandle, sendRequest,
  acceptRequest, removeFriendship, cachedFriendships, cachedProfile,
  ENCOURAGEMENTS, sendEncouragement, computeFriendStreak,
} from '../lib/social.js';
import {
  watchBlockedUids, cachedBlockedUids, blockUser, reportUser, REPORT_USER_REASONS,
} from '../lib/blocks.js';
import {
  createChallenge, pickChallengeCards, challengeCardKey, challengeableCards,
  CHALLENGE_MIN_CARDS,
} from '../lib/challenges.js';
import ChallengesPanel from '../components/ChallengesPanel.jsx';
import GroupsPanel from '../components/GroupsPanel.jsx';
import { weekStartDate } from '../lib/xp.js';
import { BUTTON_RESET, SectionHeader } from '../components/common.jsx';

const MEDAL = ['🥇', '🥈', '🥉'];

// The one-tap friend-streak nudge (plan So3) reuses an existing preset verbatim
// rather than adding a new phrase — it already fits ("about to break" is
// exactly when a streak needs keeping alive), and the safeguarding rule here
// is never free text, so adding a phrase is a last resort, not a default.
const STREAK_NUDGE_PHRASE = '🔥 Keep that streak alive!';

// ── Encouragement phrase picker dialog ───────────────────────────────────────
function EncouragePicker({ open, toName, onClose, onSend }) {
  const [selected, setSelected] = useState(null);
  const [busy, setBusy] = useState(false);

  const handleSend = async () => {
    if (!selected) return;
    setBusy(true);
    try { await onSend(selected); onClose(); }
    finally { setBusy(false); setSelected(null); }
  };

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>Encourage {toName}</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          Pick a message to send, they&apos;ll see it next time they open the app.
        </Typography>
        <Stack spacing={1}>
          {ENCOURAGEMENTS.map((phrase) => (
            <Box key={phrase} component="button" type="button"
              aria-pressed={selected === phrase}
              onClick={() => setSelected(phrase)}
              sx={{
                ...BUTTON_RESET, display: 'block', width: '100%',
                px: 2, py: 1.25, borderRadius: 2,
                border: '1.5px solid',
                borderColor: selected === phrase ? 'primary.main' : 'divider',
                bgcolor: selected === phrase ? 'action.selected' : 'transparent',
                transition: 'all .12s',
                '&:hover': { borderColor: 'primary.main', bgcolor: 'action.hover' },
              }}>
              <Typography variant="body2">{phrase}</Typography>
            </Box>
          ))}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" startIcon={<SendIcon />}
          disabled={!selected || busy} onClick={handleSend}>
          {busy ? 'Sending…' : 'Send'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ── Challenge-a-friend subject picker (Trello So4) ──────────────────────────
// No free text anywhere: picking a subject is the only input, the 10 cards
// and the eventual result are both structured data built elsewhere.
function ChallengeSubjectPicker({ open, toName, subjects, onClose, onPick }) {
  const [selected, setSelected] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (open) setSelected(null); }, [open]);

  const handlePick = async () => {
    if (!selected) return;
    setBusy(true);
    try { await onPick(selected); }
    finally { setBusy(false); onClose(); }
  };

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>Challenge {toName}</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          Pick a subject, they&apos;ll get the same 10 questions to beat your score on.
        </Typography>
        {subjects.length === 0 ? (
          <Alert severity="info">
            Add a subject with some premade cards first, then you can challenge friends on it.
          </Alert>
        ) : (
          <Stack spacing={1}>
            {subjects.map((s) => (
              <Box key={s.id} component="button" type="button"
                aria-pressed={selected === s.id}
                onClick={() => setSelected(s.id)}
                sx={{
                  ...BUTTON_RESET, display: 'block', width: '100%',
                  px: 2, py: 1.25, borderRadius: 2,
                  border: '1.5px solid',
                  borderColor: selected === s.id ? 'primary.main' : 'divider',
                  bgcolor: selected === s.id ? 'action.selected' : 'transparent',
                  transition: 'all .12s',
                  '&:hover': { borderColor: 'primary.main', bgcolor: 'action.hover' },
                }}>
                <Typography variant="body2">{s.name}</Typography>
              </Box>
            ))}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" startIcon={<SportsScoreIcon />}
          disabled={!selected || busy} onClick={handlePick}>
          {busy ? 'Challenging…' : 'Challenge'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ── Report-a-user reason picker (block/report primitive) ───────────────────
// Deliberately a fixed reason list, no free text — same affordance as the
// card-content report reasons (lib/cardReports.js).
function ReportUserPicker({ open, name, onClose, onSend }) {
  const [selected, setSelected] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (open) setSelected(null); }, [open]);

  const handleSend = async () => {
    if (!selected) return;
    setBusy(true);
    try { await onSend(selected); }
    finally { setBusy(false); onClose(); }
  };

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>Report {name}</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          This goes to our admin, not to {name}. Pick what's wrong.
        </Typography>
        <Stack spacing={1}>
          {REPORT_USER_REASONS.map(({ id, label }) => (
            <Box key={id} component="button" type="button"
              aria-pressed={selected === id}
              onClick={() => setSelected(id)}
              sx={{
                ...BUTTON_RESET, display: 'block', width: '100%',
                px: 2, py: 1.25, borderRadius: 2,
                border: '1.5px solid',
                borderColor: selected === id ? 'primary.main' : 'divider',
                bgcolor: selected === id ? 'action.selected' : 'transparent',
                transition: 'all .12s',
                '&:hover': { borderColor: 'primary.main', bgcolor: 'action.hover' },
              }}>
              <Typography variant="body2">{label}</Typography>
            </Box>
          ))}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" color="warning" startIcon={<OutlinedFlagIcon />}
          disabled={!selected || busy} onClick={handleSend}>
          {busy ? 'Reporting…' : 'Report'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ── Block confirmation ───────────────────────────────────────────────────────
function BlockConfirmDialog({ open, name, onClose, onConfirm }) {
  const [busy, setBusy] = useState(false);
  const handleConfirm = async () => {
    setBusy(true);
    try { await onConfirm(); } finally { setBusy(false); onClose(); }
  };
  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>Block {name}?</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary">
          {name} won't be able to add you, message you or challenge you again, and any
          friendship between you ends now. You can't undo this from here — let us know
          through Feedback if you need to unblock someone.
        </Typography>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" color="error" startIcon={<BlockIcon />} disabled={busy} onClick={handleConfirm}>
          {busy ? 'Blocking…' : 'Block'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ── Main page ─────────────────────────────────────────────────────────────────
export default function Friends() {
  const { user } = useAuth();
  const nav = useNavigate();
  const me = user?.uid;
  const myName = user?.displayName || user?.email?.split('@')[0] || 'Someone';
  const { streak, weeklyXp, level, myStudyDays, subjects, flashcards } = useData();

  // Both seeded from the session cache (Trello #178) so arriving from HQ, where
  // MiniLeaderboard has already loaded the same data, paints the board on the
  // first frame instead of after a long-poll round-trip.
  const [friendships, setFriendships] = useState(() => cachedFriendships(me) ?? []);
  const [profiles, setProfiles] = useState({});
  const [handleInput, setHandleInput] = useState('');
  // Claimed handle: seeded from the live profile, with an instant local override
  // the moment a first-timer claims one on this page.
  const [claimedHandle, setClaimedHandle] = useState(null);
  // `undefined` = the profile hasn't been read yet; `null` = read, no profile.
  // The distinction gates the username prompt below.
  const [myProfile, setMyProfile] = useState(() => cachedProfile(me));
  const myHandle = claimedHandle || myProfile?.displayHandle || null;
  // Assume the user already has a username until we've actually checked. Almost
  // everyone does, and showing the "pick a username" card on every page load
  // only to yank it away a moment later made the page look broken.
  const handleChecked = myProfile !== undefined;
  const [msg, setMsg] = useState(null); // { type, text }
  const [busy, setBusy] = useState(false);
  const [encouragePicker, setEncouragePicker] = useState(null); // { uid, name }
  const [addOpen, setAddOpen] = useState(false);
  const [addOk, setAddOk] = useState(null); // brief "request sent" confirmation
  const [sendOk, setSendOk] = useState(null); // brief confirmation name
  const [sendErr, setSendErr] = useState(null); // throttle / failure notice
  const [challengeTarget, setChallengeTarget] = useState(null); // { uid, name }
  const [challengeOk, setChallengeOk] = useState(null); // brief confirmation name
  const [blockedUids, setBlockedUids] = useState(() => cachedBlockedUids(me) ?? new Set());
  const [moreMenu, setMoreMenu] = useState(null); // { anchorEl, uid, name, friendshipId }
  const [reportTarget, setReportTarget] = useState(null); // { uid, name }
  const [blockTarget, setBlockTarget] = useState(null); // { uid, name, friendshipId }
  const [blockOk, setBlockOk] = useState(null);
  const [reportOk, setReportOk] = useState(null);

  // The six confirmations above feed one snackbar (Trello #525). Derived
  // rather than a seventh piece of state, so every existing setter keeps
  // working and there is no way for the banner and the flag to disagree.
  const toast = useMemo(() => {
    if (sendOk) return { severity: 'success', message: `Encouragement sent to ${sendOk}` };
    if (sendErr) return { severity: 'info', message: sendErr };
    if (challengeOk) return { severity: 'success', message: `Challenge sent to ${challengeOk}` };
    if (addOk) return { severity: 'success', message: `Friend request sent to ${addOk}` };
    if (blockOk) return { severity: 'success', message: `${blockOk} is blocked` };
    if (reportOk) return { severity: 'success', message: `${reportOk} has been reported` };
    return null;
  }, [sendOk, sendErr, challengeOk, addOk, blockOk, reportOk]);

  const clearToast = useCallback(() => {
    setSendOk(null); setSendErr(null); setChallengeOk(null);
    setAddOk(null); setBlockOk(null); setReportOk(null);
  }, []);

  useEffect(() => watchFriendships(me, setFriendships), [me]);
  useEffect(() => (me ? watchProfile(me, setMyProfile) : undefined), [me]);
  useEffect(() => watchBlockedUids(me, setBlockedUids), [me]);

  // Blocking is bidirectional for display purposes: once either side has
  // blocked the other, neither should see the other anywhere on this page —
  // the rules only enforce it going forward on writes (and only once a human
  // deploys them), so this is the part that's live immediately.
  const visibleFriendships = useMemo(
    () => friendships.filter((f) => !blockedUids.has(f.users.find((u) => u !== me))),
    [friendships, blockedUids, me],
  );

  const otherUids = useMemo(() => {
    const s = new Set();
    for (const f of visibleFriendships) for (const u of f.users) if (u !== me) s.add(u);
    return [...s].sort();
  }, [visibleFriendships, me]);

  useEffect(() => watchProfiles(otherUids, setProfiles), [otherUids.join(',')]); // eslint-disable-line

  const accepted = visibleFriendships.filter((f) => f.status === 'accepted');
  const incoming = visibleFriendships.filter((f) => f.status === 'pending' && f.requestedBy !== me);
  const outgoing = visibleFriendships.filter((f) => f.status === 'pending' && f.requestedBy === me);
  const otherOf = (f) => f.users.find((u) => u !== me);

  const openMoreMenu = (e, uid, name, friendshipId) => setMoreMenu({ anchorEl: e.currentTarget, uid, name, friendshipId });
  const closeMoreMenu = () => setMoreMenu(null);

  // Decline / cancel / remove all resolve to the same removeFriendship()
  // write, and none of their call sites had error handling: a rejection
  // (offline, or permission-denied if the other side blocked first) left the
  // row on screen with nothing said, on the one page where every other
  // action now visibly reports a failure (Trello #525, `4338ad9`).
  const doRemoveFriendship = async (id) => {
    try {
      await removeFriendship(id);
    } catch (e) {
      console.warn('[friends] removeFriendship failed:', e?.code || e?.message);
      setSendErr('Could not do that right now, check your connection and try again.');
    }
  };

  const doBlock = async () => {
    const { uid, name, friendshipId } = blockTarget;
    try {
      if (friendshipId) await removeFriendship(friendshipId).catch(() => {});
      await blockUser(me, uid);
      setBlockOk(name);
    } catch (e) {
      console.warn('[friends] blockUser failed:', e?.code || e?.message);
      setSendErr('Could not block them right now, check your connection and try again.');
    }
  };

  const doReport = async (reason) => {
    try {
      await reportUser(me, reportTarget.uid, reason);
      setReportOk(reportTarget.name);
    } catch (e) {
      console.warn('[friends] reportUser failed:', e?.code || e?.message);
      setSendErr('Could not send that report right now, check your connection and try again.');
    }
  };

  const addFriend = async () => {
    // Usernames replaced email entirely (Trello #134) — an email address is
    // personal data and students were having to share one to add a friend.
    const target = handleInput.trim().toLowerCase().replace(/^@/, '');
    setMsg(null);
    if (!target) return;
    if (myHandle && target === myHandle.toLowerCase()) { setMsg({ type: 'warning', text: "That's you!" }); return; }
    setBusy(true);
    try {
      const prof = await findProfileByHandle(target);
      if (!prof) {
        setMsg({ type: 'warning', text: `No one is using @${target}. Usernames are case-insensitive, check the spelling.` });
        return;
      }
      if (prof.uid === me) { setMsg({ type: 'warning', text: "That's you!" }); return; }
      if (blockedUids.has(prof.uid)) {
        setMsg({ type: 'warning', text: "You can't add them." });
        return;
      }
      if (otherUids.includes(prof.uid)) {
        setMsg({ type: 'info', text: 'You already have a friendship or pending request with them.' });
        return;
      }
      await sendRequest(me, prof.uid);
      setHandleInput('');
      // Success closes the dialog — the confirmation belongs on the page, next
      // to the leaderboard the new friend will appear on.
      setAddOpen(false);
      setAddOk(prof.name || `@${target}`);
    } catch (e) {
      // A student got the raw Firestore error code and a note about deploying
      // security rules — neither of which means anything to them or is anything
      // they can act on. Say what happened and what to do; keep the diagnostic
      // in the console where it's actually useful (Trello #179).
      console.warn('[friends] sendRequest failed:', e?.code || e?.message);
      setMsg({
        type: 'error',
        text: e?.code === 'permission-denied'
          ? "You're not allowed to add that person right now. If this keeps happening, let us know through Feedback."
          : "Couldn't send that request, check your connection and try again.",
      });
    } finally { setBusy(false); }
  };

  // Cache fallback so a friend's row shows their real name straight away rather
  // than sitting on "Student" until their own listener reports in.
  const profOf = (uid) => profiles[uid] || cachedProfile(uid) || {};
  const profName = (uid) => profOf(uid).name || 'Student';

  // Leaderboard: me + accepted friends, ranked by this week's XP then streak
  // (plan So2) — resets every Monday, so joining late never means a race
  // nobody new can win. A friend's weeklyXp only counts when it's actually
  // stamped with the current week; otherwise it's whatever they had left
  // over the last time they opened the app, not something earned this week.
  const thisWeek = weekStartDate();
  const board = useMemo(() => {
    const rows = [{ uid: me, name: myName, handle: myHandle, photo: user?.photoURL, streak: streak || 0, xp: weeklyXp || 0, level: level?.level || 1, isMe: true }];
    for (const f of accepted) {
      const o = otherOf(f);
      const p = profOf(o);
      const xp = p.weekKey === thisWeek ? (p.weeklyXp || 0) : 0;
      rows.push({ uid: o, name: p.name || 'Student', handle: p.displayHandle || null, photo: p.photo, streak: p.streak || 0, xp, level: p.level || 1, friendshipId: f.id });
    }
    return rows.sort((a, b) => (b.xp - a.xp) || (b.streak - a.streak));
  }, [accepted, profiles, me, myName, myHandle, user?.photoURL, streak, weeklyXp, level, thisWeek]);

  // One-tap nudge (plan So3): fires the SAME sendEncouragement() pipeline as
  // the picker below, just pre-filled with STREAK_NUDGE_PHRASE so there's no
  // dialog in the way for the one case where tapping fast actually matters —
  // the friend hasn't studied yet today and the mutual streak is about to
  // lapse. Shares the picker's throttle/error handling verbatim.
  const sendNudge = async (uid, name) => {
    try {
      await sendEncouragement(me, myName, uid, STREAK_NUDGE_PHRASE);
      setSendOk(name);
    } catch (e) {
      if (e?.code === 'throttled') { setSendErr(e.message); return; }
      console.warn('[friends] sendEncouragement (nudge) failed:', e?.code || e?.message);
      setSendErr('Could not send that right now, check your connection and try again.');
    }
  };

  // Subjects with enough library cards to actually build a challenge from
  // (Trello So4) — only library cards have a cross-account identity (see
  // lib/challenges.js), so a subject with none, or only a handful, can't
  // found one.
  const challengeableSubjects = useMemo(
    () => subjects.filter((s) => challengeableCards(flashcards, s.id).length >= CHALLENGE_MIN_CARDS),
    [subjects, flashcards],
  );

  const sendChallenge = async (subjectId) => {
    const deck = pickChallengeCards(flashcards, subjectId);
    const cardKeys = deck.map(challengeCardKey).filter(Boolean);
    try {
      await createChallenge(me, challengeTarget.uid, subjectId, cardKeys);
      setChallengeOk(challengeTarget.name);
    } catch (e) {
      console.warn('[friends] createChallenge failed:', e?.code || e?.message);
      setSendErr(
        e?.code === 'permission-denied'
          ? "You're not allowed to challenge them right now. If this keeps happening, let us know through Feedback."
          : "Couldn't send that challenge right now, check your connection and try again.",
      );
    }
  };

  const todayStr = dayjs().format('YYYY-MM-DD');

  return (
    <Box>
      <Typography variant="h4" sx={{ fontWeight: 800, mb: 0.5, fontSize: { xs: '1.75rem', sm: '2.125rem' } }}>Crew</Typography>
      <Typography color="text.secondary" sx={{ mb: 3 }}>
        XP rewards marks earned and cards mastered, not time spent.
      </Typography>

      {/* Received encouragements now surface in the top-bar notification centre
          (Trello #140) rather than a second inbox down here. */}


      {/* Pick a username — the gate for everything below. Once claimed this tile
          is done; changing it afterwards lives on the profile page (Trello
          #151) so there's one place identity is managed. */}
      {handleChecked && !myHandle && <UsernameCard onClaimed={setClaimedHandle} />}

      {/* Adding a friend is a dialog off the leaderboard now (Trello #158) —
          it's a once-in-a-while action and didn't earn permanent panel space. */}

      {/* Incoming requests */}
      {incoming.length > 0 && (
        <Card sx={{ mt: 2 }}>
          <CardContent>
            <SectionHeader>Friend requests</SectionHeader>
            <Stack spacing={1}>
              {incoming.map((f) => {
                const o = otherOf(f);
                return (
                  <Stack key={f.id} direction="row" alignItems="center" spacing={1}>
                    <Avatar src={profOf(o).photo} sx={{ width: 32, height: 32 }}>{profName(o)[0]}</Avatar>
                    <Typography variant="body2" sx={{ flex: 1, minWidth: 0 }} noWrap>{profName(o)}</Typography>
                    <Tooltip title="Accept"><IconButton size="small" color="success" aria-label="Accept" onClick={() => acceptRequest(f.id)}><CheckIcon fontSize="small" /></IconButton></Tooltip>
                    <Tooltip title="Decline"><IconButton size="small" color="error" aria-label="Decline" onClick={() => doRemoveFriendship(f.id)}><CloseIcon fontSize="small" /></IconButton></Tooltip>
                    <Tooltip title="More">
                      <IconButton size="small" aria-label={`More options for ${profName(o)}`} onClick={(e) => openMoreMenu(e, o, profName(o), f.id)}>
                        <MoreVertIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                  </Stack>
                );
              })}
            </Stack>
          </CardContent>
        </Card>
      )}

      {/* Leaderboard */}
      <Card sx={{ mt: 2 }}>
        <CardContent>
          <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1.5 }}>
            <EmojiEventsIcon sx={{ color: '#FFB300' }} />
            <Typography variant="subtitle1" sx={{ flex: 1 }}>Leaderboard, this week</Typography>
            {myHandle && (
              <Tooltip title={outgoing.length > 0 ? `Add a friend (${outgoing.length} pending)` : 'Add a friend'}>
                <IconButton size="small" color="primary" aria-label="Add a friend"
                  onClick={() => { setMsg(null); setAddOpen(true); }}>
                  {/* Dot shows there's a sent request still waiting, even
                      before the dialog that lists them is open (Trello #528). */}
                  <Badge color="warning" variant="dot" invisible={outgoing.length === 0}>
                    <PersonAddAlt1Icon fontSize="small" />
                  </Badge>
                </IconButton>
              </Tooltip>
            )}
          </Stack>
          <Stack spacing={1}>
            {board.map((row, i) => {
              // Mutual streak (plan So3) and the friend-action row below —
              // these used to live on a separate "Your friends" card
              // (Trello #528: same people, same info, pointless as two
              // lists) — computed on demand from each side's own
              // `recentStudyDays`, not a shared doc, so undefined on a
              // friend's profile just means they haven't synced since this
              // shipped, or the rules deploy hasn't landed yet, and reads as
              // "no streak" rather than erroring.
              const friendRecent = !row.isMe ? profOf(row.uid).recentStudyDays : null;
              const mutualStreak = friendRecent ? computeFriendStreak(myStudyDays, friendRecent) : 0;
              const friendStudiedToday = (friendRecent || []).includes(todayStr);
              const showNudge = mutualStreak === 1 && myStudyDays.includes(todayStr) && !friendStudiedToday;
              return (
                <Box key={row.uid} sx={{
                  borderRadius: 1.5, px: 1.25, py: 1,
                  bgcolor: row.isMe ? 'action.selected' : 'transparent',
                  border: '1px solid', borderColor: row.isMe ? 'primary.main' : 'divider',
                }}>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                    <Pop delay={Math.min(i, 5) * 0.05} sx={{ width: 28, textAlign: 'center', fontWeight: 700, fontSize: '1.1rem' }}>
                      {MEDAL[i] || i + 1}
                    </Pop>
                    <Avatar src={row.photo} sx={{ width: 32, height: 32 }}>{row.name[0]}</Avatar>
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography variant="body2" sx={{ fontWeight: row.isMe ? 700 : 500 }} noWrap>
                        {row.name}{row.isMe ? ' (you)' : ''}
                      </Typography>
                      {/* Name over @handle (Trello #158) — the handle is what people
                          swap to add each other, so it belongs beside the name
                          rather than in a panel of its own. */}
                      <Typography variant="caption" color="text.secondary" noWrap
                        sx={{ display: 'block' }}>
                        {row.handle ? `@${row.handle} · ` : ''}Level {row.level}
                      </Typography>
                    </Box>
                    <Typography variant="body2" sx={{ fontWeight: 700, color: 'primary.main' }}><CountUp value={row.xp} /> XP</Typography>
                    <Chip size="small" icon={<LocalFireDepartmentIcon sx={{ fontSize: '15px !important', color: '#FF6D00 !important' }} />}
                      label={row.streak} sx={{ fontWeight: 700, minWidth: 56 }} />
                  </Box>
                  {!row.isMe && (
                    <Stack direction="row" spacing={0.5} justifyContent="flex-end" flexWrap="wrap" useFlexGap
                      sx={{ mt: 0.75 }}>
                      {mutualStreak > 0 && (
                        <Tooltip title={`${mutualStreak}-day streak with ${row.name}`}>
                          <Chip size="small" label={`🔥 ${mutualStreak}`} sx={{ fontWeight: 700 }} />
                        </Tooltip>
                      )}
                      {showNudge && (
                        <Tooltip title={`Nudge ${row.name} — they haven't studied today yet, keep your streak alive`}>
                          <IconButton size="small" color="warning" aria-label={`Nudge ${row.name}`} onClick={() => sendNudge(row.uid, row.name)}>
                            <NotificationsActiveIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                      )}
                      <Tooltip title={`Challenge ${row.name} to a quiz`}>
                        <IconButton size="small" color="secondary" aria-label={`Challenge ${row.name} to a quiz`}
                          onClick={() => setChallengeTarget({ uid: row.uid, name: row.name })}>
                          <SportsScoreIcon fontSize="small" />
                        </IconButton>
                      </Tooltip>
                      <Tooltip title="Send encouragement">
                        <IconButton size="small" color="primary" aria-label={`Send encouragement to ${row.name}`}
                          onClick={() => setEncouragePicker({ uid: row.uid, name: row.name })}>
                          <SendIcon fontSize="small" />
                        </IconButton>
                      </Tooltip>
                      {/* Remove/Report/Block live in this one menu rather than
                          three more icons on an already busy row — the same
                          call the old "Your friends" card made (Trello #525). */}
                      <Tooltip title="More">
                        <IconButton size="small" aria-label={`More options for ${row.name}`}
                          onClick={(e) => openMoreMenu(e, row.uid, row.name, row.friendshipId)}>
                          <MoreVertIcon fontSize="small" />
                        </IconButton>
                      </Tooltip>
                    </Stack>
                  )}
                </Box>
              );
            })}
          </Stack>
          {accepted.length === 0 && (
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
              Add a friend to start competing, once they accept, they'll appear here.
            </Typography>
          )}
        </CardContent>
      </Card>

      {/* Challenges: incoming to accept, outstanding to play, completed results
          (Trello So4) — self-contained, including its own play dialog. */}
      <ChallengesPanel me={me} myName={myName} profOf={profOf} subjects={subjects} flashcards={flashcards} />

      {/* Study groups (plan So1) — merged in from their own page (Trello
          #477): a nice-to-have alongside friends, not a separate destination.
          blockedUids is this page's own listener, passed down rather than
          GroupsPanel opening an identical one of its own (Trello #492). */}
      <GroupsPanel blockedUids={blockedUids} />

      <Divider sx={{ my: 2 }} />
      <Typography variant="caption" color="text.secondary">
        Only your name, photo, study streak and totals are shared with friends.
      </Typography>

      {/* Add a friend by username */}
      <Dialog open={addOpen} onClose={() => setAddOpen(false)} fullWidth maxWidth="xs">
        <DialogTitle>Add a friend</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            You&apos;re <Box component="span" sx={{ fontWeight: 700 }}>@{myHandle}</Box>, give
            them that to be added back. Change it on your profile.
          </Typography>
          <TextField autoFocus fullWidth size="small" label="Friend's username" value={handleInput}
            placeholder="@aoife_k"
            onChange={(e) => setHandleInput(e.target.value.replace(/\s/g, ''))}
            inputProps={{ spellCheck: false }}
            onKeyDown={(e) => e.key === 'Enter' && !busy && handleInput.trim() && addFriend()} />
          {msg && <Alert severity={msg.type} sx={{ mt: 1.5 }} onClose={() => setMsg(null)}>{msg.text}</Alert>}

          {/* Requests you've sent that haven't been accepted yet (Trello
              #528) — used to be their own card next to the leaderboard;
              they belong here, where you'd actually come looking for them
              and can see at a glance which ones are still pending. */}
          {outgoing.length > 0 && (
            <>
              <Divider sx={{ my: 2 }} />
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
                Sent, waiting on them
              </Typography>
              <Stack spacing={1}>
                {outgoing.map((f) => {
                  const o = otherOf(f);
                  return (
                    <Stack key={f.id} direction="row" alignItems="center" spacing={1}>
                      <Avatar src={profOf(o).photo} sx={{ width: 28, height: 28 }}>{profName(o)[0]}</Avatar>
                      <Typography variant="body2" sx={{ flex: 1, minWidth: 0 }} noWrap>{profName(o)}</Typography>
                      <Chip size="small" label="Pending" />
                      <Tooltip title="Cancel request">
                        <IconButton size="small" aria-label={`Cancel request to ${profName(o)}`} onClick={() => doRemoveFriendship(f.id)}>
                          <CloseIcon fontSize="small" />
                        </IconButton>
                      </Tooltip>
                    </Stack>
                  );
                })}
              </Stack>
            </>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => nav('/you')}>Change mine</Button>
          <Box sx={{ flex: 1 }} />
          <Button onClick={() => setAddOpen(false)}>Cancel</Button>
          <Button variant="contained" startIcon={<PersonAddAlt1Icon />}
            disabled={busy || !handleInput.trim()} onClick={addFriend}>
            {busy ? 'Sending…' : 'Add'}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Challenge-a-friend subject picker */}
      <ChallengeSubjectPicker
        open={!!challengeTarget}
        toName={challengeTarget?.name || ''}
        subjects={challengeableSubjects}
        onClose={() => setChallengeTarget(null)}
        onPick={sendChallenge}
      />

      {/* Encourage phrase picker */}
      <EncouragePicker
        open={!!encouragePicker}
        toName={encouragePicker?.name || ''}
        onClose={() => setEncouragePicker(null)}
        onSend={async (phrase) => {
          // sendEncouragement throws when throttled — surface the wait rather
          // than letting the rejection escape and drop the send silently.
          try {
            await sendEncouragement(me, myName, encouragePicker.uid, phrase);
            setSendOk(encouragePicker.name);
          } catch (e) {
            // The throttle message is written for a student to read (Trello
            // #179's own pattern); anything else — a raw Firestore error —
            // isn't, so it stays in the console (Trello #247).
            if (e?.code === 'throttled') { setSendErr(e.message); return; }
            console.warn('[friends] sendEncouragement failed:', e?.code || e?.message);
            setSendErr('Could not send that right now, check your connection and try again.');
          }
        }}
      />

      {/* Block/report primitive (prerequisite for So1/So5) — a single "more"
          menu off each friend/request row rather than two more icon buttons
          crowding an already-busy row. */}
      <Menu anchorEl={moreMenu?.anchorEl} open={!!moreMenu} onClose={closeMoreMenu}>
        {moreMenu?.friendshipId && (
          <MenuItem onClick={() => { doRemoveFriendship(moreMenu.friendshipId); closeMoreMenu(); }}>
            <CloseIcon fontSize="small" sx={{ mr: 1 }} /> Remove {moreMenu?.name}
          </MenuItem>
        )}
        {moreMenu?.friendshipId && <Divider />}
        <MenuItem onClick={() => { setReportTarget({ uid: moreMenu.uid, name: moreMenu.name }); closeMoreMenu(); }}>
          <OutlinedFlagIcon fontSize="small" sx={{ mr: 1 }} /> Report {moreMenu?.name}
        </MenuItem>
        <MenuItem onClick={() => { setBlockTarget({ uid: moreMenu.uid, name: moreMenu.name, friendshipId: moreMenu.friendshipId }); closeMoreMenu(); }}>
          <BlockIcon fontSize="small" sx={{ mr: 1 }} /> Block {moreMenu?.name}
        </MenuItem>
      </Menu>

      <ReportUserPicker
        open={!!reportTarget}
        name={reportTarget?.name || ''}
        onClose={() => setReportTarget(null)}
        onSend={doReport}
      />

      <BlockConfirmDialog
        open={!!blockTarget}
        name={blockTarget?.name || ''}
        onClose={() => setBlockTarget(null)}
        onConfirm={doBlock}
      />

      {/* Six separate confirmations used to render inline at the top of the
          page (Trello #525). Each one appeared *in* the layout, so sending an
          encouragement pushed the leaderboard down the screen — the page
          moved under you at the moment you were reading it, and the message
          was nowhere near the button you pressed. One snackbar, which is what
          the old code's own comment already called it. */}
      <Snackbar open={!!toast} autoHideDuration={4000} onClose={clearToast}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}>
        <Alert severity={toast?.severity || 'success'} variant="filled" onClose={clearToast}>
          {toast?.message || ''}
        </Alert>
      </Snackbar>
    </Box>
  );
}
