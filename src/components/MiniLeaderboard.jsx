import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Box, Card, CardContent, Typography, Stack, Avatar, Chip, Button,
} from '@mui/material';
import EmojiEventsIcon from '@mui/icons-material/EmojiEvents';
import LocalFireDepartmentIcon from '@mui/icons-material/LocalFireDepartment';
import { useAuth } from '../contexts/AuthContext.jsx';
import { useData } from '../contexts/DataContext.jsx';
import {
  watchFriendships, watchProfiles, cachedFriendships, cachedProfile,
} from '../lib/social.js';
import { weekStartDate } from '../lib/xp.js';
import { FONT_MONO } from '../theme.js';

const MEDAL = ['🥇', '🥈', '🥉'];

/**
 * Compact crew leaderboard shown right after a study session (flashcards or a
 * past paper) so the social race is part of the win, not buried in a tab.
 * Renders nothing while loading; with no friends it shows a recruit nudge.
 */
export default function MiniLeaderboard({ sx }) {
  const nav = useNavigate();
  const { user } = useAuth();
  const me = user?.uid;
  const { streak, weeklyXp, level } = useData();

  // Seeded from the session cache (Trello #178): coming back to HQ after the
  // first load renders the board on the first frame instead of holding it blank
  // for a network round-trip. null still means "genuinely never loaded".
  const [friendships, setFriendships] = useState(() => cachedFriendships(me) ?? null);
  const [profiles, setProfiles] = useState({});

  useEffect(() => (me ? watchFriendships(me, setFriendships) : undefined), [me]);

  const accepted = useMemo(
    () => (friendships || []).filter((f) => f.status === 'accepted'), [friendships]);
  const otherUids = useMemo(() => {
    const s = new Set();
    for (const f of accepted) for (const u of f.users) if (u !== me) s.add(u);
    return [...s].sort();
  }, [accepted, me]);

  useEffect(() => watchProfiles(otherUids, setProfiles), [otherUids.join(',')]); // eslint-disable-line

  if (friendships === null) return null;

  // Weekly league (plan So2): a friend's weeklyXp only counts when it's
  // actually stamped with the current week — otherwise it's left over from
  // whenever they last opened the app, which would let someone's leftover
  // total from last week outrank everyone who's genuinely studied this one.
  const thisWeek = weekStartDate();
  const board = [
    { uid: me, name: 'You', photo: user?.photoURL, streak: streak || 0, xp: weeklyXp || 0, level: level?.level || 1, isMe: true },
    ...otherUids.map((uid) => {
      // Cache fallback keeps a friend's name and XP on screen for the frame
      // before their listener reports in, rather than flashing "Student · 0 XP".
      const p = profiles[uid] || cachedProfile(uid) || {};
      const xp = p.weekKey === thisWeek ? (p.weeklyXp || 0) : 0;
      return { uid, name: p.name || 'Student', photo: p.photo, streak: p.streak || 0, xp, level: p.level || 1 };
    }),
  ].sort((a, b) => (b.xp - a.xp) || (b.streak - a.streak)).slice(0, 5);

  const myRank = board.findIndex((r) => r.isMe) + 1;

  return (
    <Card sx={{ textAlign: 'left', ...sx }}>
      <CardContent>
        <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1.25 }}>
          <EmojiEventsIcon sx={{ color: '#FFB300', fontSize: 20 }} />
          <Typography variant="subtitle2" sx={{ flex: 1 }}>Crew standings, this week</Typography>
          {otherUids.length > 0 && (
            <Typography sx={{ fontFamily: FONT_MONO, fontSize: '0.68rem', fontWeight: 700, color: myRank === 1 ? 'success.main' : 'text.secondary' }}>
              {myRank === 1 ? 'TOP SPOT' : `RANK #${myRank}`}
            </Typography>
          )}
        </Stack>

        {otherUids.length === 0 ? (
          <Stack direction="row" alignItems="center" spacing={1.5}>
            <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }}>
              No rivals yet, recruit your crew and turn every session into a race.
            </Typography>
            <Button size="small" variant="outlined" onClick={() => nav('/friends')}>Add crew</Button>
          </Stack>
        ) : (
          <>
            <Stack spacing={0.75}>
              {board.map((row, i) => (
                <Stack key={row.uid} direction="row" alignItems="center" spacing={1.25} sx={{
                  px: 1.25, py: 0.75, borderRadius: 1,
                  border: '1.5px solid', borderColor: row.isMe ? 'primary.main' : 'divider',
                  bgcolor: row.isMe ? 'action.selected' : 'transparent',
                }}>
                  <Typography sx={{ width: 26, textAlign: 'center', fontFamily: FONT_MONO, fontWeight: 700, fontSize: '0.85rem' }}>
                    {MEDAL[i] || i + 1}
                  </Typography>
                  <Avatar src={row.photo} sx={{ width: 26, height: 26, fontSize: '0.75rem' }}>{row.name[0]}</Avatar>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography variant="body2" sx={{ fontWeight: row.isMe ? 700 : 500 }} noWrap>
                      {row.name}
                    </Typography>
                    <Typography sx={{ fontFamily: FONT_MONO, fontSize: '0.6rem', color: 'text.secondary' }}>
                      LVL {row.level}
                    </Typography>
                  </Box>
                  <Typography sx={{ fontFamily: FONT_MONO, fontWeight: 700, fontSize: '0.72rem', color: 'primary.main' }}>
                    {row.xp.toLocaleString()} XP
                  </Typography>
                  <Chip size="small"
                    icon={<LocalFireDepartmentIcon sx={{ fontSize: '14px !important', color: '#FF6D00 !important' }} />}
                    label={row.streak} sx={{ fontWeight: 700, minWidth: 48, height: 22 }} />
                </Stack>
              ))}
            </Stack>
            <Button size="small" fullWidth sx={{ mt: 1 }} onClick={() => nav('/friends')}>
              Full crew board →
            </Button>
          </>
        )}
      </CardContent>
    </Card>
  );
}
