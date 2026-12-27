import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Box, Stack, Typography, IconButton, Chip, Menu, MenuItem, Divider, Tooltip, Slider,
} from '@mui/material';
import { useTheme, alpha } from '@mui/material/styles';
import TimerIcon from '@mui/icons-material/Timer';
import TimerOffIcon from '@mui/icons-material/TimerOff';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import PauseIcon from '@mui/icons-material/Pause';
import RestartAltIcon from '@mui/icons-material/RestartAlt';
import SettingsIcon from '@mui/icons-material/Settings';
import { playSfx } from '../lib/sfx.js';
import {
  DEFAULTS, formatClock, nextPhase, phaseLabel, phaseSeconds, remainingSeconds,
} from '../lib/sessionTimer.js';

const MODE_LABEL = {
  off: 'No timer',
  stopwatch: 'Stopwatch',
  countdown: 'Countdown',
  pomodoro: 'Pomodoro',
};

/**
 * Optional timer for a study session (Trello #529).
 *
 * A strip above the session rather than a screen of its own, because the
 * session already owns the page — the existing PomodoroTimer takes the whole
 * screen, which is right for "just sit and revise" and wrong here, where the
 * student is answering questions and the clock is a glance, not the task.
 *
 * It never interrupts. When a phase ends it changes colour, relabels, and
 * plays a short sound; it does not open a dialog. A modal arriving while
 * someone is mid-answer takes the screen away at the worst possible moment,
 * and the student learns to turn the timer off rather than be ambushed by it.
 *
 * Off by default, and the choice is remembered, so a student who wants no
 * clock is never shown one twice.
 */
export default function SessionTimer({ settings, saveSettings }) {
  const theme = useTheme();
  const cfg = useMemo(() => ({
    mode: settings?.sessionTimerMode ?? DEFAULTS.mode,
    workMins: settings?.sessionTimerWorkMins ?? DEFAULTS.workMins,
    breakMins: settings?.sessionTimerBreakMins ?? DEFAULTS.breakMins,
    longBreakMins: DEFAULTS.longBreakMins,
    cycle: DEFAULTS.cycle,
  }), [settings]);

  const [phase, setPhase] = useState('work');
  const [completed, setCompleted] = useState(0);
  const [startedAt, setStartedAt] = useState(() => Date.now());
  const [paused, setPaused] = useState(false);
  const [pausedAt, setPausedAt] = useState(null);
  const [now, setNow] = useState(() => Date.now());
  const [menu, setMenu] = useState(null);
  const announced = useRef(false);

  const running = cfg.mode !== 'off';

  // One interval, re-reading the clock. The displayed value is derived from
  // timestamps (see sessionTimer.js), so a throttled background tab catches up
  // the moment it is foregrounded instead of drifting minutes slow.
  useEffect(() => {
    if (!running || paused) return undefined;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [running, paused]);

  const elapsedMs = (paused && pausedAt ? pausedAt : now) - startedAt;

  const reset = useCallback((toPhase = 'work') => {
    setPhase(toPhase);
    setStartedAt(Date.now());
    setNow(Date.now());
    setPaused(false);
    setPausedAt(null);
    announced.current = false;
  }, []);

  const setMode = useCallback((mode) => {
    saveSettings?.({ sessionTimerMode: mode });
    setCompleted(0);
    reset('work');
    setMenu(null);
  }, [saveSettings, reset]);

  const left = running && cfg.mode !== 'stopwatch'
    ? remainingSeconds(paused && pausedAt ? pausedAt : startedAt, phase,
      paused && pausedAt ? pausedAt : now, cfg)
    : 0;

  // Phase end: announce once, then roll over for pomodoro. A countdown stops
  // at zero and waits — it was asked for a fixed block, not a cycle.
  useEffect(() => {
    if (!running || cfg.mode === 'stopwatch' || paused) return;
    if (left > 0) { announced.current = false; return; }
    if (announced.current) return;
    announced.current = true;
    // 'complete' for a finished focus block, 'match' as the nudge back from a
    // break. Both exist in sfx.js — playSfx ignores an unknown name silently,
    // so a typo here would just be a timer that never makes a sound.
    playSfx(phase === 'work' ? 'complete' : 'match');
    if (cfg.mode === 'pomodoro') {
      const done = phase === 'work' ? completed + 1 : completed;
      if (phase === 'work') setCompleted(done);
      reset(nextPhase(phase, done, cfg));
    }
  }, [left, running, paused, phase, completed, cfg, reset]);

  if (!running) {
    return (
      <Stack direction="row" justifyContent="flex-end" sx={{ mb: 1 }}>
        <Tooltip title="Add a timer">
          <IconButton size="small" aria-label="Add a timer to this session"
            onClick={(e) => setMenu(e.currentTarget)}>
            <TimerOffIcon fontSize="small" />
          </IconButton>
        </Tooltip>
        <TimerMenu anchor={menu} onClose={() => setMenu(null)} mode={cfg.mode} onPick={setMode}
          cfg={cfg} saveSettings={saveSettings} />
      </Stack>
    );
  }

  const isBreak = phase !== 'work';
  const tone = isBreak ? theme.palette.success.main : theme.palette.primary.main;
  const display = cfg.mode === 'stopwatch' ? formatClock(elapsedMs / 1000) : formatClock(left);
  const total = phaseSeconds(phase, cfg);
  const pct = cfg.mode === 'stopwatch' ? 0 : ((total - left) / total) * 100;

  return (
    <Box sx={{
      mb: 1.5, px: 1.5, py: 0.75, borderRadius: 1.5, position: 'relative', overflow: 'hidden',
      border: '2px solid', borderColor: alpha(tone, 0.5), bgcolor: alpha(tone, 0.06),
    }}>
      {/* Progress as a fill behind the row, so the clock is readable at a
          glance without a second element competing for the space. */}
      {cfg.mode !== 'stopwatch' && (
        <Box aria-hidden sx={{
          position: 'absolute', inset: 0, width: `${pct}%`,
          bgcolor: alpha(tone, 0.12), transition: 'width 1s linear',
        }} />
      )}
      <Stack direction="row" alignItems="center" spacing={1} sx={{ position: 'relative' }}>
        <TimerIcon fontSize="small" sx={{ color: tone }} />
        <Typography sx={{
          fontWeight: 800, fontVariantNumeric: 'tabular-nums', minWidth: 62, color: tone,
        }}>
          {display}
        </Typography>
        {cfg.mode === 'pomodoro' && (
          <Chip size="small" variant="outlined" label={phaseLabel(phase)}
            sx={{ borderColor: alpha(tone, 0.5) }} />
        )}
        {cfg.mode === 'pomodoro' && completed > 0 && (
          <Typography variant="caption" color="text.secondary">
            {completed} done
          </Typography>
        )}
        <Box sx={{ flex: 1 }} />
        <IconButton size="small" aria-label={paused ? 'Resume timer' : 'Pause timer'}
          onClick={() => {
            if (paused) {
              // Resume where it left off: shift the start by the time spent
              // paused, so a pause doesn't quietly eat the block.
              setStartedAt((s) => s + (Date.now() - pausedAt));
              setPausedAt(null);
              setNow(Date.now());
            } else {
              setPausedAt(Date.now());
            }
            setPaused((p) => !p);
          }}>
          {paused ? <PlayArrowIcon fontSize="small" /> : <PauseIcon fontSize="small" />}
        </IconButton>
        <IconButton size="small" aria-label="Restart timer" onClick={() => reset(phase)}>
          <RestartAltIcon fontSize="small" />
        </IconButton>
        <IconButton size="small" aria-label="Timer settings" onClick={(e) => setMenu(e.currentTarget)}>
          <SettingsIcon fontSize="small" />
        </IconButton>
      </Stack>
      <TimerMenu anchor={menu} onClose={() => setMenu(null)} mode={cfg.mode} onPick={setMode}
        cfg={cfg} saveSettings={saveSettings} />
    </Box>
  );
}

function TimerMenu({ anchor, onClose, mode, onPick, cfg, saveSettings }) {
  return (
    <Menu anchorEl={anchor} open={!!anchor} onClose={onClose}>
      {['off', 'stopwatch', 'countdown', 'pomodoro'].map((m) => (
        <MenuItem key={m} selected={m === mode} onClick={() => onPick(m)}>
          {MODE_LABEL[m]}
        </MenuItem>
      ))}
      {(mode === 'countdown' || mode === 'pomodoro') && <Divider />}
      {(mode === 'countdown' || mode === 'pomodoro') && (
        <Box sx={{ px: 2, py: 1, width: 210 }} onClick={(e) => e.stopPropagation()}>
          <Typography variant="caption" color="text.secondary">
            Focus: {cfg.workMins} min
          </Typography>
          <Slider size="small" value={cfg.workMins} min={5} max={60} step={5}
            aria-label="Focus minutes"
            onChange={(_, v) => saveSettings?.({ sessionTimerWorkMins: v })} />
          {mode === 'pomodoro' && (
            <>
              <Typography variant="caption" color="text.secondary">
                Break: {cfg.breakMins} min
              </Typography>
              <Slider size="small" value={cfg.breakMins} min={1} max={20} step={1}
                aria-label="Break minutes"
                onChange={(_, v) => saveSettings?.({ sessionTimerBreakMins: v })} />
            </>
          )}
        </Box>
      )}
    </Menu>
  );
}
