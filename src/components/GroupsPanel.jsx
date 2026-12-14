import { useEffect, useMemo, useState } from 'react';
import dayjs from 'dayjs';
import {
  Box, Card, CardContent, Typography, Stack, Button, TextField, IconButton,
  Chip, Divider, Alert, LinearProgress, Dialog, DialogTitle, DialogContent,
  DialogActions, Menu, MenuItem, Avatar,
} from '@mui/material';
import GroupsIcon from '@mui/icons-material/Groups';
import AddIcon from '@mui/icons-material/Add';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import ExitToAppIcon from '@mui/icons-material/ExitToApp';
import MoreVertIcon from '@mui/icons-material/MoreVert';
import BlockIcon from '@mui/icons-material/Block';
import OutlinedFlagIcon from '@mui/icons-material/OutlinedFlag';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import { useAuth } from '../contexts/AuthContext.jsx';
import {
  createGroup, joinGroupByCode, leaveGroup, watchMyGroups, cachedGroups,
  validateGroupName, GROUP_GOAL_DEFAULT, GROUP_NAME_MAX,
} from '../lib/groups.js';
import { watchProfiles } from '../lib/social.js';
import { blockUser, reportUser, REPORT_USER_REASONS } from '../lib/blocks.js';
import { FONT_MONO } from '../theme.js';
import { BUTTON_RESET } from './common.jsx';

// ── Create / join dialogs ────────────────────────────────────────────────────
function CreateGroupDialog({ open, onClose, onCreate }) {
  const [name, setName] = useState('');
  const [goal, setGoal] = useState(String(GROUP_GOAL_DEFAULT));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);

  useEffect(() => { if (open) { setName(''); setGoal(String(GROUP_GOAL_DEFAULT)); setErr(null); } }, [open]);

  const problem = validateGroupName(name);
  const handleCreate = async () => {
    if (problem) { setErr(problem); return; }
    setBusy(true); setErr(null);
    try { await onCreate(name, Number(goal) || GROUP_GOAL_DEFAULT); onClose(); }
    catch (e) { setErr(e?.message || 'Could not create that group.'); }
    finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>New study group</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          You'll get a code to share — anyone with it can join, nobody can find the
          group any other way.
        </Typography>
        <Stack spacing={2}>
          <TextField label="Group name" value={name} autoFocus
            onChange={(e) => setName(e.target.value.slice(0, GROUP_NAME_MAX))}
            helperText={`${name.length}/${GROUP_NAME_MAX}`} fullWidth />
          <TextField label="Weekly goal (cards, shared by everyone)" type="number" value={goal}
            onChange={(e) => setGoal(e.target.value)} fullWidth />
        </Stack>
        {err && <Alert severity="error" sx={{ mt: 1.5 }}>{err}</Alert>}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={busy || !name.trim()} onClick={handleCreate}>
          {busy ? 'Creating…' : 'Create'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function JoinGroupDialog({ open, onClose, onJoin }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);

  useEffect(() => { if (open) { setCode(''); setErr(null); } }, [open]);

  const handleJoin = async () => {
    setBusy(true); setErr(null);
    try { await onJoin(code); onClose(); }
    catch (e) { setErr(e?.message || 'Could not join that group.'); }
    finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>Join a study group</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          Ask whoever made the group for its code.
        </Typography>
        <TextField label="Group code" value={code} autoFocus
          onChange={(e) => setCode(e.target.value.toUpperCase().slice(0, 6))}
          inputProps={{ style: { fontFamily: FONT_MONO, letterSpacing: '0.2em' } }}
          fullWidth />
        {err && <Alert severity="error" sx={{ mt: 1.5 }}>{err}</Alert>}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={busy || !code.trim()} onClick={handleJoin}>
          {busy ? 'Joining…' : 'Join'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ── Block / report (same primitive Friends.jsx uses) ─────────────────────────
function ReportMemberDialog({ open, name, onClose, onSend }) {
  const [selected, setSelected] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) setSelected(null); }, [open]);

  const handleSend = async () => {
    if (!selected) return;
    setBusy(true);
    try { await onSend(selected); } finally { setBusy(false); onClose(); }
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
            <Box key={id} component="button" type="button" aria-pressed={selected === id}
              onClick={() => setSelected(id)}
              sx={{
                ...BUTTON_RESET, display: 'block', width: '100%', px: 2, py: 1.25, borderRadius: 2,
                border: '1.5px solid', borderColor: selected === id ? 'primary.main' : 'divider',
                bgcolor: selected === id ? 'action.selected' : 'transparent', transition: 'all .12s',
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

function BlockMemberDialog({ open, name, onClose, onConfirm }) {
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
          You won't see {name} in any group, and they can't add you, message you or
          challenge you. This doesn't remove either of you from the group — let us know
          through Feedback if you need to undo it.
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

// ── One group card ────────────────────────────────────────────────────────────
function GroupCard({ group, me, blockedUids, profiles, onLeave, onBlock, onReport }) {
  const [menu, setMenu] = useState(null); // { anchorEl, uid, name }
  const [copyOk, setCopyOk] = useState(false);

  const members = useMemo(
    () => (group.memberUids || []).filter((u) => !blockedUids.has(u)),
    [group.memberUids, blockedUids]);

  const profOf = (uid) => profiles[uid] || {};
  const today = dayjs().format('YYYY-MM-DD');
  const studiedToday = (uid) => !!(profOf(uid).recentStudyDays || []).includes(today);

  const totalCards = members.reduce((a, u) => a + (Number(profOf(u).weeklyCards) || 0), 0);
  const goal = group.goalCards || GROUP_GOAL_DEFAULT;
  const pct = Math.min(100, Math.round((totalCards / goal) * 100));

  const copyCode = async () => {
    try { await navigator.clipboard.writeText(group.code); setCopyOk(true); setTimeout(() => setCopyOk(false), 1500); }
    catch { /* clipboard unavailable, non-fatal */ }
  };

  return (
    <Card>
      <CardContent>
        <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
          <GroupsIcon color="primary" />
          <Typography variant="subtitle1" sx={{ flex: 1, fontWeight: 700 }}>{group.name}</Typography>
          <Button size="small" startIcon={<ContentCopyIcon />} onClick={copyCode}>
            {copyOk ? 'Copied!' : group.code}
          </Button>
          <IconButton size="small" aria-label={`Leave ${group.name}`} onClick={() => onLeave(group.id)}>
            <ExitToAppIcon fontSize="small" />
          </IconButton>
        </Stack>

        <Typography variant="caption" color="text.secondary">
          {totalCards} / {goal} cards this week · {members.length} member{members.length === 1 ? '' : 's'}
        </Typography>
        <LinearProgress variant="determinate" value={pct} sx={{ height: 8, borderRadius: 4, mt: 0.5, mb: 1.5 }} />

        <Divider sx={{ mb: 1 }} />
        <Stack spacing={1}>
          {members.map((uid) => {
            const p = profOf(uid);
            const name = p.name || 'Student';
            return (
              <Stack key={uid} direction="row" alignItems="center" spacing={1}>
                <Avatar src={p.photo} sx={{ width: 28, height: 28, fontSize: 14 }}>{name[0]}</Avatar>
                <Typography variant="body2" sx={{ flex: 1, minWidth: 0 }} noWrap>
                  {name}{uid === me ? ' (you)' : ''}
                </Typography>
                {studiedToday(uid) && (
                  <Chip size="small" color="success" icon={<CheckCircleIcon />} label="studied today" />
                )}
                <Chip size="small" variant="outlined" label={`${Number(p.weeklyCards) || 0} cards`} />
                {uid !== me && (
                  <IconButton size="small" aria-label={`More options for ${name}`}
                    onClick={(e) => setMenu({ anchorEl: e.currentTarget, uid, name })}>
                    <MoreVertIcon fontSize="small" />
                  </IconButton>
                )}
              </Stack>
            );
          })}
        </Stack>
      </CardContent>

      <Menu anchorEl={menu?.anchorEl} open={!!menu} onClose={() => setMenu(null)}>
        <MenuItem onClick={() => { onReport(menu.uid, menu.name); setMenu(null); }}>
          <OutlinedFlagIcon fontSize="small" sx={{ mr: 1 }} /> Report {menu?.name}
        </MenuItem>
        <MenuItem onClick={() => { onBlock(menu.uid, menu.name); setMenu(null); }}>
          <BlockIcon fontSize="small" sx={{ mr: 1 }} /> Block {menu?.name}
        </MenuItem>
      </Menu>
    </Card>
  );
}

/**
 * Study groups (plan So1): a class, or a set of friends, sharing a weekly
 * cards-reviewed goal and seeing who's studied today. Joined only by code —
 * there is no "browse groups" anywhere, by design (safeguarding: private by
 * default, nothing that exposes a student to a stranger).
 *
 * Lives inside Crew (Friends.jsx) rather than its own page/tab (Trello #477)
 * — groups are a nice-to-have alongside friends, not a separate destination,
 * and the two shared the block/report primitive already.
 *
 * `blockedUids` comes from Friends.jsx rather than a listener of its own
 * (Trello #492) — Friends.jsx already subscribes to it, and opening the same
 * `users/{me}/blocks` listener a second time here was one of the stacked
 * cold listens behind the "leaderboard takes 10 seconds to load" complaint.
 */
export default function GroupsPanel({ blockedUids }) {
  const { user } = useAuth();
  const me = user?.uid;

  const [groups, setGroups] = useState(() => cachedGroups(me) ?? []);
  const [profiles, setProfiles] = useState({});
  const [createOpen, setCreateOpen] = useState(false);
  const [joinOpen, setJoinOpen] = useState(false);
  const [err, setErr] = useState(null);
  const [reportTarget, setReportTarget] = useState(null);
  const [blockTarget, setBlockTarget] = useState(null);

  useEffect(() => watchMyGroups(me, setGroups), [me]);

  const visibleGroups = useMemo(
    () => groups.filter((g) => !blockedUids.has(g.createdBy) || g.createdBy === me),
    [groups, blockedUids, me]);

  // One shared profiles listener for every member of every visible group,
  // instead of each GroupCard opening its own (Trello #492) — a student in
  // several groups used to cold-start one listener per group on top of
  // Friends.jsx's own, and watchProfiles already dedupes overlapping uids.
  const allMembers = useMemo(() => {
    const s = new Set();
    for (const g of visibleGroups) for (const u of (g.memberUids || [])) if (!blockedUids.has(u)) s.add(u);
    return [...s].sort();
  }, [visibleGroups, blockedUids]);

  useEffect(() => watchProfiles(allMembers, setProfiles), [allMembers.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleCreate = (name, goal) => createGroup(me, name, goal);
  const handleJoin = (code) => joinGroupByCode(me, code);
  const handleLeave = (groupId) => leaveGroup(me, groupId).catch(() => setErr('Could not leave right now, check your connection.'));
  const handleBlock = (uid) => blockUser(me, uid).catch(() => setErr('Could not block them right now, check your connection.'));
  const handleReport = (reason) => reportUser(me, reportTarget.uid, reason)
    .catch(() => setErr('Could not send that report right now, check your connection.'));

  return (
    <Card sx={{ mt: 2 }}>
      <CardContent>
        <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1.5 }}>
          <GroupsIcon color="primary" />
          <Typography variant="subtitle1" sx={{ flex: 1 }}>Study groups</Typography>
          <Button size="small" variant="outlined" onClick={() => setJoinOpen(true)}>Join</Button>
          <Button size="small" variant="contained" startIcon={<AddIcon />} onClick={() => setCreateOpen(true)}>
            New
          </Button>
        </Stack>

        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          A group everyone studies toward together — weekly goal, who's studied today, no
          chat. Only reachable by the code you share.
        </Typography>

        {err && <Alert severity="warning" sx={{ mb: 2 }} onClose={() => setErr(null)}>{err}</Alert>}

        {visibleGroups.length === 0 ? (
          <Typography variant="body2" color="text.secondary">
            No groups yet. Create one for your class or your friends, or join one with a code.
          </Typography>
        ) : (
          <Stack spacing={2}>
            {visibleGroups.map((g) => (
              <GroupCard key={g.id} group={g} me={me} blockedUids={blockedUids} profiles={profiles}
                onLeave={handleLeave}
                onBlock={(uid, name) => setBlockTarget({ uid, name })}
                onReport={(uid, name) => setReportTarget({ uid, name })} />
            ))}
          </Stack>
        )}
      </CardContent>

      <CreateGroupDialog open={createOpen} onClose={() => setCreateOpen(false)} onCreate={handleCreate} />
      <JoinGroupDialog open={joinOpen} onClose={() => setJoinOpen(false)} onJoin={handleJoin} />
      <ReportMemberDialog open={!!reportTarget} name={reportTarget?.name || ''}
        onClose={() => setReportTarget(null)} onSend={handleReport} />
      <BlockMemberDialog open={!!blockTarget} name={blockTarget?.name || ''}
        onClose={() => setBlockTarget(null)} onConfirm={() => handleBlock(blockTarget.uid)} />
    </Card>
  );
}
