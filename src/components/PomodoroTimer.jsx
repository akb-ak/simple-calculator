import { useEffect, useRef, useState, useCallback } from 'react';
import {
  Box, Typography, Button, Stack, IconButton, Slider, Card, CardContent,
  Chip, alpha,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import PauseIcon from '@mui/icons-material/Pause';
import SkipNextIcon from '@mui/icons-material/SkipNext';
import CloseIcon from '@mui/icons-material/Close';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import TimerIcon from '@mui/icons-material/Timer';
import CoffeeIcon from '@mui/icons-material/Coffee';

// ── SVG circular progress ring ─────────────────────────────────────────────
function Ring({ progress, colour, size = 220, stroke = 14, children }) {
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  const dash = circ * (1 - Math.max(0, Math.min(1, progress)));
  return (
    <Box sx={{ position: 'relative', width: size, height: size, flexShrink: 0 }}>
      <svg width={size} height={size} style={{ transform: 'rotate(-90deg)' }}>
        <circle cx={size / 2} cy={size / 2} r={r}
          fill="none" stroke="rgba(128,128,128,0.15)" strokeWidth={stroke} />
        <circle cx={size / 2} cy={size / 2} r={r}
          fill="none" stroke={colour} strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circ}
          strokeDashoffset={dash}
          style={{ transition: 'stroke-dashoffset 0.9s linear' }} />
      </svg>
      <Box sx={{
        position: 'absolute', inset: 0, display: 'flex',
        alignItems: 'center', justifyContent: 'center', flexDirection: 'column',
      }}>
        {children}
      </Box>
    </Box>
  );
}

const fmt = (s) =>
  `${Math.floor(s / 60).toString().padStart(2, '0')}:${(s % 60).toString().padStart(2, '0')}`;

// ── Setup screen ───────────────────────────────────────────────────────────
function Setup({ topic, subject, colour, onStart, onExit }) {
  const [workMins, setWorkMins] = useState(25);
  const [breakMins, setBreakMins] = useState(5);
  const [sessionCount, setSessionCount] = useState(4);

  return (
    <Box sx={{ maxWidth: 480, mx: 'auto', px: 2, py: 3 }}>
      <Stack direction="row" alignItems="center" sx={{ mb: 3 }}>
        <IconButton aria-label="Exit timer" onClick={onExit} sx={{ mr: 1 }}><CloseIcon /></IconButton>
        <Box sx={{ flex: 1 }}>
          <Typography variant="caption" color="text.secondary">{subject?.name}</Typography>
          <Typography variant="h6" sx={{ fontWeight: 700, lineHeight: 1.2 }}>{topic?.name}</Typography>
        </Box>
      </Stack>

      <Card sx={{ mb: 3, borderLeft: `5px solid ${colour}` }}>
        <CardContent>
          <Stack spacing={3}>
            <Box>
              <Stack direction="row" justifyContent="space-between" sx={{ mb: 0.5 }}>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>Focus time</Typography>
                <Typography variant="body2" color="primary">{workMins} min</Typography>
              </Stack>
              <Slider value={workMins} min={5} max={60} step={5}
                onChange={(_, v) => setWorkMins(v)} valueLabelDisplay="auto"
                marks={[5,10,15,20,25,30,45,60].map(v => ({ value: v }))} />
            </Box>

            <Box>
              <Stack direction="row" justifyContent="space-between" sx={{ mb: 0.5 }}>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>Break time</Typography>
                <Typography variant="body2" color="secondary">{breakMins} min</Typography>
              </Stack>
              <Slider value={breakMins} min={1} max={20} step={1}
                onChange={(_, v) => setBreakMins(v)} valueLabelDisplay="auto"
                color="secondary" />
            </Box>

            <Box>
              <Stack direction="row" justifyContent="space-between" sx={{ mb: 0.5 }}>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>Sessions</Typography>
                <Typography variant="body2">{sessionCount}</Typography>
              </Stack>
              <Slider value={sessionCount} min={1} max={8} step={1}
                onChange={(_, v) => setSessionCount(v)} valueLabelDisplay="auto"
                marks />
            </Box>
          </Stack>

          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 2 }}>
            Total study time: ~{workMins * sessionCount} min
          </Typography>
        </CardContent>
      </Card>

      <Button fullWidth variant="contained" size="large" startIcon={<TimerIcon />}
        onClick={() => onStart({ workMins, breakMins, sessionCount })}>
        Start session
      </Button>
    </Box>
  );
}

// ── Main timer ─────────────────────────────────────────────────────────────
/**
 * Full-page Pomodoro timer for own-revision sessions.
 *
 * Props:
 *   topic       – topic object { id, name, subjectId }
 *   subject     – subject object
 *   onExit      – called when user exits without completing
 *   onComplete  – called with (minutesStudied) when session finishes
 */
export default function PomodoroTimer({ topic, subject, onExit, onComplete }) {
  const theme = useTheme();
  const colour = subject?.colour || theme.palette.primary.main;
  const isDark = theme.palette.mode === 'dark';

  const [config, setConfig] = useState(null); // null = setup screen
  const [phase, setPhase] = useState('work'); // 'work' | 'break'
  const [session, setSession] = useState(1);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [running, setRunning] = useState(false);
  const [studiedMins, setStudiedMins] = useState(0);
  const [finished, setFinished] = useState(false);

  const timerRef = useRef(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null; }
  }, []);

  // Tick
  useEffect(() => {
    if (!running) { clearTimer(); return; }
    timerRef.current = setInterval(() => {
      setSecondsLeft((s) => {
        if (s <= 1) {
          clearTimer();
          setRunning(false);
          return 0;
        }
        return s - 1;
      });
    }, 1000);
    return clearTimer;
  }, [running, clearTimer]);

  // Phase auto-advance when secondsLeft hits 0
  useEffect(() => {
    if (secondsLeft !== 0 || running || !config) return;
    if (phase === 'work') {
      const newStudied = studiedMins + config.workMins;
      setStudiedMins(newStudied);
      if (session >= config.sessionCount) {
        setFinished(true);
        onComplete?.(newStudied);
        return;
      }
      setPhase('break');
      setSecondsLeft(config.breakMins * 60);
      // Auto-start break
      setRunning(true);
    } else {
      setSession((s) => s + 1);
      setPhase('work');
      setSecondsLeft(config.workMins * 60);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [secondsLeft, running, config]);

  const handleStart = (cfg) => {
    setConfig(cfg);
    setPhase('work');
    setSession(1);
    setSecondsLeft(cfg.workMins * 60);
    setStudiedMins(0);
    setFinished(false);
    setRunning(true);
  };

  const skip = () => {
    clearTimer();
    setRunning(false);
    setSecondsLeft(0);
  };

  const togglePause = () => setRunning((r) => !r);

  // ── Setup screen ──────────────────────────────────────────────────────────
  if (!config) {
    return (
      <Setup topic={topic} subject={subject} colour={colour}
        onStart={handleStart} onExit={onExit} />
    );
  }

  // ── Finished screen ───────────────────────────────────────────────────────
  if (finished) {
    return (
      <Box sx={{ maxWidth: 480, mx: 'auto', px: 2, py: 6, textAlign: 'center' }}>
        <CheckCircleIcon sx={{ fontSize: 72, color: 'success.main', mb: 2 }} />
        <Typography variant="h5" sx={{ fontWeight: 800, mb: 1 }}>Session complete!</Typography>
        <Typography color="text.secondary" sx={{ mb: 4 }}>
          You studied <b>{studiedMins} minutes</b> of {topic?.name}.
        </Typography>
        <Button fullWidth variant="contained" size="large" onClick={() => onComplete?.(studiedMins)}>
          Rate &amp; save
        </Button>
      </Box>
    );
  }

  // ── Active timer ──────────────────────────────────────────────────────────
  const totalSecs = (phase === 'work' ? config.workMins : config.breakMins) * 60;
  const progress = totalSecs > 0 ? 1 - secondsLeft / totalSecs : 0;
  const ringColour = phase === 'work' ? colour : theme.palette.secondary.main;
  const isBreak = phase === 'break';

  return (
    <Box sx={{
      minHeight: '100vh', display: 'flex', flexDirection: 'column',
      background: isDark
        ? `linear-gradient(160deg, ${alpha(ringColour, 0.18)}, ${alpha(theme.palette.background.paper, 0.95)})`
        : `linear-gradient(160deg, ${alpha(ringColour, 0.10)}, ${alpha('#fff', 0.97)})`,
    }}>
      {/* Header */}
      <Stack direction="row" alignItems="center" sx={{ px: 2, pt: 2 }}>
        <IconButton aria-label="Exit timer" onClick={() => { clearTimer(); onExit?.(); }}><CloseIcon /></IconButton>
        <Box sx={{ flex: 1, textAlign: 'center' }}>
          <Typography variant="caption" color="text.secondary">{subject?.name}</Typography>
          <Typography variant="subtitle2" sx={{ fontWeight: 700 }} noWrap>{topic?.name}</Typography>
        </Box>
        <Chip size="small" label={`${session}/${config.sessionCount}`} />
      </Stack>

      {/* Phase label */}
      <Box sx={{ textAlign: 'center', mt: 3, mb: 1 }}>
        {isBreak
          ? <Chip icon={<CoffeeIcon />} label="Break time, step away!" color="secondary" />
          : <Chip icon={<TimerIcon />} label="Focus" sx={{ bgcolor: alpha(colour, 0.15) }} />}
      </Box>

      {/* Ring */}
      <Box sx={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', py: 2 }}>
        <Ring progress={progress} colour={ringColour}>
          <Typography sx={{ fontSize: '3rem', fontWeight: 800, lineHeight: 1, fontVariantNumeric: 'tabular-nums' }}>
            {fmt(secondsLeft)}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {isBreak ? 'until break ends' : 'remaining'}
          </Typography>
        </Ring>
      </Box>

      {/* Progress dots */}
      <Stack direction="row" justifyContent="center" spacing={1} sx={{ mb: 3 }}>
        {Array.from({ length: config.sessionCount }).map((_, i) => (
          <Box key={i} sx={{
            width: 10, height: 10, borderRadius: '50%',
            bgcolor: i < session - 1 ? 'success.main'
              : i === session - 1 ? ringColour
              : 'action.disabled',
            transition: 'background-color 0.3s',
          }} />
        ))}
      </Stack>

      {/* Controls */}
      <Stack direction="row" justifyContent="center" spacing={2} sx={{ pb: 4, px: 2 }}>
        <Button variant="outlined" startIcon={<SkipNextIcon />}
          onClick={skip} disabled={secondsLeft === 0}>
          {isBreak ? 'Skip break' : 'Skip'}
        </Button>

        <Button variant="contained" size="large"
          startIcon={running ? <PauseIcon /> : <PlayArrowIcon />}
          onClick={togglePause}
          sx={{ minWidth: 140, bgcolor: ringColour, '&:hover': { bgcolor: alpha(ringColour, 0.85) } }}>
          {running ? 'Pause' : 'Resume'}
        </Button>

        <Button variant="outlined" color="success" startIcon={<CheckCircleIcon />}
          onClick={() => { clearTimer(); setFinished(true); onComplete?.(studiedMins + (phase === 'work' ? Math.ceil((totalSecs - secondsLeft) / 60) : 0)); }}>
          Done
        </Button>
      </Stack>
    </Box>
  );
}
