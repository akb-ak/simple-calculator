import { useState } from 'react';
import { useNavigate, Link as RouterLink } from 'react-router-dom';
import * as motion from 'motion/react-client';
import { Box, Card, CardContent, Typography, Stack, alpha, Link as MuiLink } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import InsightsIcon from '@mui/icons-material/Insights';
import CalendarMonthIcon from '@mui/icons-material/CalendarMonth';
import ScienceIcon from '@mui/icons-material/Science';
import AutoGraphIcon from '@mui/icons-material/AutoGraph';
import Diversity3Icon from '@mui/icons-material/Diversity3';
import GroupsIcon from '@mui/icons-material/Groups';
import IosShareIcon from '@mui/icons-material/IosShare';
import AdminPanelSettingsIcon from '@mui/icons-material/AdminPanelSettings';
import FeedbackIcon from '@mui/icons-material/Feedback';
import MilitaryTechIcon from '@mui/icons-material/MilitaryTech';
import { useAuth } from '../contexts/AuthContext.jsx';
import { isAdmin } from '../lib/library.js';
import { FONT_MONO } from '../theme.js';
import FeedbackButton from '../components/FeedbackButton.jsx';
import HelpDialog from '../components/HelpDialog.jsx';
import HelpOutlineIcon from '@mui/icons-material/HelpOutline';
import { BUTTON_RESET } from '../components/common.jsx';

function LinkTile({ icon, label, colour, onClick }) {
  const theme = useTheme();
  const c = colour || theme.palette.primary.main;
  return (
    <Card component={motion.button} type="button"
      whileHover={{ y: -3, scale: 1.02 }} whileTap={{ scale: 0.97 }}
      transition={{ type: 'spring', stiffness: 420, damping: 26 }}
      sx={{ ...BUTTON_RESET, display: 'block', flex: '1 1 120px', minWidth: 120, '&:hover': { boxShadow: 4 } }}
      onClick={onClick}>
      <CardContent sx={{ p: '14px !important', textAlign: 'center' }}>
        <Box sx={{ width: 40, height: 40, borderRadius: 2.5, mx: 'auto', mb: 0.75, display: 'grid', placeItems: 'center',
          bgcolor: alpha(c, theme.palette.mode === 'dark' ? 0.22 : 0.12), color: c }}>{icon}</Box>
        <Typography variant="body2" sx={{ fontWeight: 700 }}>{label}</Typography>
      </CardContent>
    </Card>
  );
}

/** Help as a tile — the mobile home for the top bar's desktop-only button. */
function HelpTile() {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const c = '#48E5F2';
  return (
    <>
      <Card component={motion.button} type="button"
        whileHover={{ y: -3, scale: 1.02 }} whileTap={{ scale: 0.97 }}
        transition={{ type: 'spring', stiffness: 420, damping: 26 }}
        sx={{ ...BUTTON_RESET, display: 'block', flex: '1 1 120px', minWidth: 120, '&:hover': { boxShadow: 4 } }}
        onClick={() => setOpen(true)}>
        <CardContent sx={{ p: '14px !important', textAlign: 'center' }}>
          <Box sx={{ width: 40, height: 40, borderRadius: 2.5, mx: 'auto', mb: 0.75, display: 'grid', placeItems: 'center',
            bgcolor: alpha(c, theme.palette.mode === 'dark' ? 0.22 : 0.12), color: c }}>
            <HelpOutlineIcon />
          </Box>
          <Typography variant="body2" sx={{ fontWeight: 700 }}>Help</Typography>
        </CardContent>
      </Card>
      <HelpDialog open={open} onClose={() => setOpen(false)} />
    </>
  );
}

/** Feedback as a tile: the button renders its own dialog, so this wraps it. */
function FeedbackTile() {
  const theme = useTheme();
  const c = '#FF5CE1';
  return (
    <Card sx={{ flex: '1 1 120px', minWidth: 120, position: 'relative',
      transition: 'transform .12s, box-shadow .12s', '&:hover': { transform: 'translateY(-2px)', boxShadow: 4 } }}>
      <CardContent sx={{ p: '14px !important', textAlign: 'center' }}>
        <Box sx={{ width: 40, height: 40, borderRadius: 2.5, mx: 'auto', mb: 0.75, display: 'grid', placeItems: 'center',
          bgcolor: alpha(c, theme.palette.mode === 'dark' ? 0.22 : 0.12), color: c }}>
          <FeedbackIcon />
        </Box>
        <Typography variant="body2" sx={{ fontWeight: 700 }}>Feedback</Typography>
      </CardContent>
      {/* Cover the tile so the whole card opens the dialog. */}
      <FeedbackButton sx={{
        position: 'absolute', inset: 0, width: '100%', height: '100%',
        borderRadius: 0, opacity: 0,
      }} />
    </Card>
  );
}

/**
 * MORE — the mobile overflow tab.
 *
 * On desktop every one of these lives in the top nav bar. The mobile dock is a
 * fixed, centred bar that overflows a 360px phone past five items, so the tail
 * of that list has to go somewhere; it used to hide behind the avatar on the
 * profile page, which is not a place anybody looks for "mock exam". This is the
 * fifth dock slot, and it exists so nothing is desktop-only.
 */
export default function More() {
  const nav = useNavigate();
  const { user } = useAuth();

  return (
    <Box>
      <Typography sx={{
        fontFamily: FONT_MONO, fontWeight: 700, fontSize: '0.72rem',
        letterSpacing: '0.16em', color: 'primary.main', mb: 1.5,
      }}>
        {'//'} EVERYTHING ELSE
      </Typography>

      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
        {/* Practice moved to the mobile dock itself (Trello #279) — it's the
            app's most differentiated feature and doesn't belong two taps deep. */}
        <LinkTile icon={<Diversity3Icon />} label="Crew" colour="#FF6B9D" onClick={() => nav('/friends')} />
        <LinkTile icon={<GroupsIcon />} label="Groups" colour="#5CC8FF" onClick={() => nav('/groups')} />
        <LinkTile icon={<IosShareIcon />} label="Shared decks" colour="#4DF2A6" onClick={() => nav('/shared-decks')} />
        <LinkTile icon={<InsightsIcon />} label="Stats" colour="#48E5F2" onClick={() => nav('/progress')} />
        <LinkTile icon={<CalendarMonthIcon />} label="Planner" colour="#4DF2A6" onClick={() => nav('/calendar')} />
        <LinkTile icon={<ScienceIcon />} label="Mock exam" colour="#B98CFF" onClick={() => nav('/mock')} />
        <LinkTile icon={<AutoGraphIcon />} label="Crystal ball" colour="#FF8A5C" onClick={() => nav('/crystal')} />
        <LinkTile icon={<MilitaryTechIcon />} label="Boss round" colour="#FFD23F" onClick={() => nav('/boss-round')} />
        {/* Relocated off the mobile top bar (Trello #142). Rendered as a tile
            that clicks through to the same dialog the icon opened. */}
        <HelpTile />
        <FeedbackTile />
        {isAdmin(user) && (
          <LinkTile icon={<AdminPanelSettingsIcon />} label="Sys" colour="#FFA62E" onClick={() => nav('/admin')} />
        )}
      </Stack>

      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 2 }}>
        Your profile, subjects and settings are behind the avatar, top right.
      </Typography>

      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 2 }}>
        <MuiLink component={RouterLink} to="/privacy" color="inherit" underline="hover">Privacy</MuiLink>
        {' · '}
        <MuiLink component={RouterLink} to="/terms" color="inherit" underline="hover">Terms</MuiLink>
      </Typography>
    </Box>
  );
}
