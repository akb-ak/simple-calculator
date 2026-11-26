import {
  Box, Card, CardContent, Typography, Stack, Avatar, Chip, LinearProgress,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import LocalFireDepartmentIcon from '@mui/icons-material/LocalFireDepartment';
import { useAuth } from '../contexts/AuthContext.jsx';
import { useData } from '../contexts/DataContext.jsx';
import { FONT_MONO } from '../theme.js';
import Settings from './Settings.jsx';
import UsernameCard from '../components/UsernameCard.jsx';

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

      {/* The launchpad grid that used to sit here is gone. Every page it linked
          to is now a tab: on desktop in the top bar, on mobile in the dock or
          behind More. Duplicating navigation on the profile page only made it
          ambiguous where a feature actually lives. */}

      {/* Subjects, app preferences, account — reuses the existing settings surface */}
      <Settings />
    </Box>
  );
}
