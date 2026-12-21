import { useState } from 'react';
import {
  Box, Card, CardContent, Typography, Stack, Avatar, Chip, LinearProgress,
  Link as MuiLink, alpha,
} from '@mui/material';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import { useTheme } from '@mui/material/styles';
import LocalFireDepartmentIcon from '@mui/icons-material/LocalFireDepartment';
import AdminPanelSettingsIcon from '@mui/icons-material/AdminPanelSettings';
import FeedbackIcon from '@mui/icons-material/Feedback';
import HelpOutlineIcon from '@mui/icons-material/HelpOutline';
import { useAuth } from '../contexts/AuthContext.jsx';
import { useData } from '../contexts/DataContext.jsx';
import { isAdmin } from '../lib/library.js';
import { FONT_MONO } from '../theme.js';
import Settings from './Settings.jsx';
import UsernameCard from '../components/UsernameCard.jsx';
import FeedbackButton from '../components/FeedbackButton.jsx';
import HelpDialog from '../components/HelpDialog.jsx';
import { BUTTON_RESET, SectionHeader } from '../components/common.jsx';

// BUTTON_RESET strips the native <button>'s own border and background so these
// tiles can look like the Card they are rather than a button; put back the
// same hard border and paper background every other card on this page gets
// from the theme's MuiCard override (theme.js), which a plain sx can't see.
const TILE_SX = {
  ...BUTTON_RESET, display: 'block', flex: '1 1 120px', minWidth: 120,
  border: (theme) => `2px solid ${theme.custom?.edge || theme.palette.divider}`,
  backgroundColor: 'background.paper',
  '&:hover': { boxShadow: 4 },
};

function TileBody({ icon, label, colour }) {
  const theme = useTheme();
  return (
    <CardContent sx={{ p: '14px !important', textAlign: 'center' }}>
      <Box sx={{ width: 40, height: 40, borderRadius: 2.5, mx: 'auto', mb: 0.75, display: 'grid', placeItems: 'center',
        bgcolor: alpha(colour, theme.palette.mode === 'dark' ? 0.22 : 0.12), color: colour }}>{icon}</Box>
      <Typography variant="body2" sx={{ fontWeight: 700 }}>{label}</Typography>
    </CardContent>
  );
}

/** Help as a tile — the top bar's Help button is desktop-only (Trello #142). */
function HelpTile() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Card component="button" type="button" sx={TILE_SX} onClick={() => setOpen(true)}>
        <TileBody icon={<HelpOutlineIcon />} label="Help" colour="#48E5F2" />
      </Card>
      <HelpDialog open={open} onClose={() => setOpen(false)} />
    </>
  );
}

/** Feedback as a tile: the button renders its own dialog, so this wraps it. */
function FeedbackTile() {
  return (
    <Card sx={{ flex: '1 1 120px', minWidth: 120, position: 'relative' }}>
      <TileBody icon={<FeedbackIcon />} label="Feedback" colour="#FF5CE1" />
      {/* Cover the tile so the whole card opens the dialog. */}
      <FeedbackButton sx={{ position: 'absolute', inset: 0, width: '100%', height: '100%', borderRadius: 0, opacity: 0 }} />
    </Card>
  );
}

// XP / level progress — the mastery score that drives the leaderboard.
function LevelCard({ level }) {
  const theme = useTheme();
  const edge = theme.custom?.edge || theme.palette.divider;
  return (
    <Card sx={{ mb: 2 }}>
      <CardContent>
        <Stack direction="row" alignItems="center" spacing={1.5}>
          <Box sx={{
            width: 52, height: 52, borderRadius: 1, flexShrink: 0,
            display: 'grid', placeItems: 'center',
            border: `2px solid ${edge}`, boxShadow: `4px 4px 0 0 ${theme.palette.primary.main}`,
            bgcolor: 'background.paper',
          }}>
            <Typography sx={{ fontFamily: FONT_MONO, fontSize: '0.5rem', fontWeight: 700, color: 'text.secondary', lineHeight: 1 }}>LVL</Typography>
            <Typography sx={{ fontFamily: FONT_MONO, fontSize: '1.3rem', fontWeight: 800, lineHeight: 1, color: 'primary.main' }}>
              {level.level}
            </Typography>
          </Box>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Stack direction="row" alignItems="baseline" spacing={1}>
              <Typography variant="subtitle1" sx={{ fontWeight: 800 }}>{level.title}</Typography>
              <Typography sx={{ fontFamily: FONT_MONO, fontSize: '0.8rem', fontWeight: 700, color: 'primary.main', ml: 'auto' }}>
                {level.xp.toLocaleString()} XP
              </Typography>
            </Stack>
            <LinearProgress variant="determinate" value={level.pct}
              sx={{ height: 8, borderRadius: 0, my: 0.75,
                border: `1px solid ${edge}`, bgcolor: 'transparent',
                '& .MuiLinearProgress-bar': { borderRadius: 0 } }} />
            <Typography variant="caption" color="text.secondary">
              {level.toNext.toLocaleString()} XP to level {level.level + 1}
            </Typography>
          </Box>
        </Stack>
      </CardContent>
    </Card>
  );
}

export default function You() {
  const { user } = useAuth();
  const { streak, level } = useData();
  const nav = useNavigate();

  return (
    <Box>
      {/* Profile header */}
      <Card sx={{ mb: 2 }}>
        <CardContent sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
          <Avatar src={user?.photoURL} sx={{ width: 56, height: 56 }}>
            {user?.displayName?.[0] || 'U'}
          </Avatar>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography variant="h6" sx={{ fontWeight: 800 }} noWrap>
              {user?.displayName || 'Student'}
            </Typography>
            <Typography variant="caption" color="text.secondary" noWrap>{user?.email}</Typography>
          </Box>
          <Chip icon={<LocalFireDepartmentIcon sx={{ color: '#FF6D00 !important' }} />}
            label={`${streak}-day streak`} sx={{ fontWeight: 700 }} />
        </CardContent>
      </Card>

      {/* Username — how friends find you on Crew. This is the one place it's
          changed; Crew only offers it to first-timers who don't have one yet. */}
      <UsernameCard />

      {/* XP / level — mastery score */}
      {level && <Box sx={{ mt: 2 }}><LevelCard level={level} /></Box>}

      {/* A launchpad grid lived here once and was removed as duplicate
          navigation, because everything on it was also a tab. That held while
          More existed and does not now: More is gone (Trello #488) and these
          three are what it still carried. Crew and Stats are deliberately NOT
          here — they went to the dock (#486), and listing them again would
          recreate exactly the ambiguity that grid was deleted for. */}
      <SectionHeader sx={{ mt: 3, mb: 1.5 }}>HELP &amp; MORE</SectionHeader>

      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
        <HelpTile />
        <FeedbackTile />
        {/* Sys on the profile page for admins (Trello #487). It keeps its
            desktop tab; this is the phone route, which More used to be. */}
        {isAdmin(user) && (
          <Card component="button" type="button" sx={TILE_SX} onClick={() => nav('/admin')}>
            <TileBody icon={<AdminPanelSettingsIcon />} label="Sys" colour="#FFA62E" />
          </Card>
        )}
      </Stack>

      {/* Subjects, app preferences, account — reuses the existing settings surface */}
      <Box sx={{ mt: 3 }}><Settings /></Box>

      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 3 }}>
        <MuiLink component={RouterLink} to="/privacy" color="inherit" underline="hover">Privacy</MuiLink>
        {' · '}
        <MuiLink component={RouterLink} to="/terms" color="inherit" underline="hover">Terms</MuiLink>
      </Typography>
    </Box>
  );
}
