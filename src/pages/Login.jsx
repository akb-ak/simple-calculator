import { useState } from 'react';
import {
  Box, Button, Typography, Stack, alpha, Link as MuiLink, Alert, Collapse,
} from '@mui/material';
import { Link as RouterLink } from 'react-router-dom';
import { useTheme, keyframes } from '@mui/material/styles';
import GoogleIcon from '@mui/icons-material/Google';
import MailOutlineIcon from '@mui/icons-material/MailOutline';
import InstagramIcon from '@mui/icons-material/Instagram';
import YouTubeIcon from '@mui/icons-material/YouTube';
import { useAuth } from '../contexts/AuthContext.jsx';
import EmailAuthForm from '../components/EmailAuthForm.jsx';
import { authMessage } from '../lib/authErrors.js';
import { FONT_MONO } from '../theme.js';

const FEATURES = [
  ['auto_mark',   'Import your CCEA past papers, marked instantly by an AI examiner.'],
  ['snapshots',   'Questions shown exactly as printed, diagrams and all.'],
  ['spaced_rep',  'Flashcards scheduled right before you forget them.'],
  ['exam_review', 'Post-paper debrief that points you at your weak topics.'],
  ['curriculum',  'Units and topics pulled from the real CCEA course structure.'],
];

const TICKER = [
  'BIOLOGY', 'CHEMISTRY', 'PHYSICS', 'MATHEMATICS', 'HISTORY', 'GEOGRAPHY',
  'FRENCH', 'SPANISH', 'ENGLISH', 'DIGITAL TECH', 'BUSINESS', 'RELIGIOUS STUDIES',
];

// Trello #465 ("where tf is ur socials") — there was nowhere on the site to
// find or follow the project. IconButton covers Instagram/YouTube; MUI ships
// no TikTok icon, so it gets the same tappable treatment as plain text
// instead of a mismatched stand-in icon.
const SOCIAL_LINKS = [
  { label: 'Instagram', href: 'https://instagram.com/RevizeNAI', Icon: InstagramIcon },
  { label: 'YouTube', href: 'https://youtube.com/@RevizeNAI', Icon: YouTubeIcon },
  { label: 'TikTok', href: 'https://tiktok.com/@revizenai_official', Icon: null },
];

const scroll = keyframes`
  from { transform: translateX(0); }
  to   { transform: translateX(-50%); }
`;

export default function Login() {
  const { signIn } = useAuth();
  // For pupils whose school Google account is blocked from outside apps, or
  // who don't have one. Still entirely Firebase: see AuthContext.
  const [emailOpen, setEmailOpen] = useState(false);
  const [googleError, setGoogleError] = useState(null);

  // Google failures used to vanish into an unhandled rejection, which left a
  // pupil on a blocked school account staring at a button that did nothing.
  const googleSignIn = async () => {
    setGoogleError(null);
    try { await signIn(); } catch (e) {
      const msg = authMessage(e);
      if (msg) setGoogleError(msg);
    }
  };
  const theme = useTheme();
  const neon = theme.palette.primary.main;
  const edge = theme.custom?.edge || theme.palette.divider;

  return (
    <Box sx={{
      minHeight: '100dvh', bgcolor: 'background.default',
      display: 'flex', flexDirection: 'column',
      backgroundImage: `radial-gradient(${alpha(neon, 0.13)} 1px, transparent 1px)`,
      backgroundSize: '28px 28px',
    }}>
      {/* top strip */}
      <Box sx={{
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        px: { xs: 2.5, sm: 5 }, py: 2, borderBottom: `2px solid ${edge}`,
        bgcolor: alpha(theme.palette.background.default, 0.9),
      }}>
        <Typography sx={{ fontFamily: FONT_MONO, fontWeight: 800, letterSpacing: '0.02em' }}>
          REVIZE<Box component="span" sx={{ color: 'primary.main' }}>NAI</Box>
          <Box component="span" sx={{ color: 'primary.main', animation: 'blink 1.2s steps(1) infinite', '@keyframes blink': { '50%': { opacity: 0 } } }}>_</Box>
        </Typography>
        <Typography sx={{ fontFamily: FONT_MONO, fontSize: '0.7rem', color: 'text.secondary', letterSpacing: '0.12em' }}>
          [ CCEA · GCSE + A-LEVEL ]
        </Typography>
      </Box>

      {/* hero */}
      <Box sx={{
        flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center',
        px: { xs: 2.5, sm: 5, md: 8 }, py: { xs: 5, md: 6 }, maxWidth: 1100, mx: 'auto', width: '100%',
      }}>
        <Typography sx={{
          fontFamily: FONT_MONO, color: 'primary.main', fontWeight: 700,
          fontSize: '0.78rem', letterSpacing: '0.18em', mb: 2,
        }}>
          {'>'} BOOT SEQUENCE: EXAM SEASON
        </Typography>

        <Typography component="h1" sx={{
          fontWeight: 700, textTransform: 'uppercase', letterSpacing: '-0.03em',
          lineHeight: 0.95, mb: 3,
          fontSize: { xs: '3rem', sm: '4.5rem', md: '5.5rem' },
        }}>
          Revise
          <br />
          <Box component="span" sx={{
            color: 'primary.main',
            textShadow: `4px 4px 0 ${alpha(edge, 1)}`,
          }}>
            like you
          </Box>
          <br />
          mean it.
        </Typography>

        <Typography sx={{ color: 'text.secondary', maxWidth: 520, mb: 4, fontSize: '1.05rem', lineHeight: 1.7 }}>
          Past papers marked while you wait, flashcards that show up on schedule,
          and an examiner-grade debrief after every session. Built for Northern
          Ireland students who want the grade, not the aesthetic.
        </Typography>

        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={3} alignItems={{ sm: 'center' }} sx={{ mb: 6 }}>
          <Stack spacing={1} sx={{ flexShrink: 0 }}>
            <Button size="large" variant="contained" startIcon={<GoogleIcon />} onClick={googleSignIn}
              sx={{ px: 4, py: 1.6, fontSize: '0.95rem' }}>
              Sign in with Google
            </Button>
            <Button size="large" variant="outlined" startIcon={<MailOutlineIcon />}
              onClick={() => setEmailOpen((o) => !o)} aria-expanded={emailOpen}
              sx={{ px: 4, py: 1.1, fontSize: '0.85rem' }}>
              Use email instead
            </Button>
          </Stack>
          <Box>
            <Typography sx={{ fontFamily: FONT_MONO, fontSize: '0.72rem', color: 'text.secondary', letterSpacing: '0.08em' }}>
              FREE // PRIVATE // SYNCS EVERYWHERE
            </Typography>
            {/* Before signing up, not buried after it — this is the one moment a
                student, parent or school actually wants to check. */}
            <Typography sx={{ fontSize: '0.72rem', color: 'text.secondary', mt: 0.75 }}>
              By signing in you agree to our{' '}
              <MuiLink component={RouterLink} to="/terms" color="inherit" underline="always">terms</MuiLink>
              {' '}and{' '}
              <MuiLink component={RouterLink} to="/privacy" color="inherit" underline="always">privacy notice</MuiLink>.
            </Typography>
          </Box>
        </Stack>

        {googleError && <Alert severity="warning" sx={{ mt: -3, mb: 3, maxWidth: 560 }}>{googleError}</Alert>}
        <Collapse in={emailOpen} unmountOnExit>
          <Box sx={{ mt: -3, mb: 6, maxWidth: 420 }}><EmailAuthForm /></Box>
        </Collapse>

        {/* terminal feature list */}
        <Box sx={{
          border: `2px solid ${edge}`, borderRadius: 1.5, p: { xs: 2, sm: 2.5 },
          bgcolor: alpha(theme.palette.background.paper, 0.85),
          boxShadow: `6px 6px 0 0 ${edge}`,
          maxWidth: 560,
        }}>
          <Typography sx={{ fontFamily: FONT_MONO, fontSize: '0.68rem', color: 'text.secondary', letterSpacing: '0.14em', mb: 1.5 }}>
            $ revizenai --features
          </Typography>
          <Stack spacing={1}>
            {FEATURES.map(([tag, desc]) => (
              <Stack key={tag} direction="row" spacing={1.5} alignItems="baseline">
                <Typography sx={{ fontFamily: FONT_MONO, fontSize: '0.76rem', fontWeight: 700, color: 'primary.main', minWidth: 96 }}>
                  [{tag}]
                </Typography>
                <Typography variant="body2" sx={{ color: 'text.secondary' }}>{desc}</Typography>
              </Stack>
            ))}
          </Stack>
        </Box>
      </Box>

      {/* subject ticker */}
      <Box sx={{ borderTop: `2px solid ${edge}`, overflow: 'hidden', py: 1.25, bgcolor: 'background.paper' }}>
        <Box sx={{
          display: 'flex', width: 'max-content',
          animation: `${scroll} 28s linear infinite`,
        }}>
          {[...TICKER, ...TICKER].map((s, i) => (
            <Typography key={i} sx={{
              fontFamily: FONT_MONO, fontSize: '0.72rem', fontWeight: 700,
              letterSpacing: '0.18em', color: i % 2 ? 'text.disabled' : 'primary.main',
              px: 2.5, whiteSpace: 'nowrap',
            }}>
              {s} ✦
            </Typography>
          ))}
        </Box>
      </Box>

      {/* footer: social links */}
      <Box sx={{
        display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 2,
        borderTop: `2px solid ${edge}`, py: 1.5, bgcolor: alpha(theme.palette.background.default, 0.9),
      }}>
        <Typography sx={{ fontFamily: FONT_MONO, fontSize: '0.65rem', color: 'text.secondary', letterSpacing: '0.1em' }}>
          FOLLOW
        </Typography>
        {SOCIAL_LINKS.map(({ label, href, Icon }) => (
          <MuiLink key={label} href={href} target="_blank" rel="noopener noreferrer"
            aria-label={`RevizeNAI on ${label}`} color="inherit" underline="hover"
            sx={{ display: 'flex', alignItems: 'center', gap: 0.5, color: 'text.secondary', '&:hover': { color: 'primary.main' } }}>
            {Icon ? <Icon fontSize="small" /> : null}
            <Typography sx={{ fontFamily: FONT_MONO, fontSize: '0.72rem', fontWeight: 700 }}>{label}</Typography>
          </MuiLink>
        ))}
      </Box>
    </Box>
  );
}
