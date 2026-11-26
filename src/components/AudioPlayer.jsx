import { useEffect, useRef, useState } from 'react';
import { Box, Card, Stack, IconButton, Slider, Typography, Tooltip } from '@mui/material';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import PauseIcon from '@mui/icons-material/Pause';
import ReplayIcon from '@mui/icons-material/Replay';
import VolumeUpIcon from '@mui/icons-material/VolumeUp';
import VolumeOffIcon from '@mui/icons-material/VolumeOff';
import HeadphonesIcon from '@mui/icons-material/Headphones';

const fmt = (s) => {
  if (!Number.isFinite(s)) return '0:00';
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${m}:${String(sec).padStart(2, '0')}`;
};

/**
 * Sticky listening-paper audio player. Deliberately rendered ABOVE the
 * (re-mounting) QuestionRunner in the Practice study phase, so changing question
 * or submitting an answer never remounts this element — playback continues
 * uninterrupted across the whole paper.
 *
 * Controls: play / pause, replay (back to start), seek, and volume / mute.
 */
export default function AudioPlayer({ src }) {
  const ref = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [error, setError] = useState(false);

  // Keep the element's volume/mute in sync with state.
  useEffect(() => { if (ref.current) { ref.current.volume = volume; ref.current.muted = muted; } }, [volume, muted]);

  const toggle = () => {
    const el = ref.current;
    if (!el) return;
    if (el.paused) el.play().catch(() => setError(true));
    else el.pause();
  };

  const replay = () => {
    const el = ref.current;
    if (!el) return;
    el.currentTime = 0;
    el.play().catch(() => setError(true));
  };

  const seek = (_, v) => {
    const el = ref.current;
    if (el && Number.isFinite(duration)) { el.currentTime = (v / 100) * duration; setTime(el.currentTime); }
  };

  if (!src) return null;

  return (
    <Card variant="outlined" sx={{ mb: 1.5, p: 1.25, borderRadius: 2 }}>
      <audio
        ref={ref}
        src={src}
        preload="metadata"
        // No native `controls` — the custom buttons below are the real
        // interface, so this element itself has nothing for a screen reader
        // to announce (Trello "Add an eslint-plugin-jsx-a11y rule for
        // icon-only buttons...").
        aria-hidden="true"
        onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
        onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onError={() => setError(true)}
      />
      <Stack direction="row" alignItems="center" spacing={1}>
        <HeadphonesIcon fontSize="small" color="primary" />
        <Tooltip title={playing ? 'Pause' : 'Play'}>
          <span>
            <IconButton color="primary" size="small" onClick={toggle} disabled={error}
              aria-label={playing ? 'Pause' : 'Play'}>
              {playing ? <PauseIcon /> : <PlayArrowIcon />}
            </IconButton>
          </span>
        </Tooltip>
        <Tooltip title="Replay from start">
          <span>
            <IconButton size="small" onClick={replay} disabled={error} aria-label="Replay from start">
              <ReplayIcon fontSize="small" />
            </IconButton>
          </span>
        </Tooltip>

        {error ? (
          <Typography variant="caption" color="error" sx={{ flex: 1 }}>
            Audio couldn’t be loaded, check the listening track link.
          </Typography>
        ) : (
          <>
            <Typography variant="caption" color="text.secondary" sx={{ minWidth: 36, textAlign: 'right' }}>{fmt(time)}</Typography>
            <Slider size="small" value={duration ? (time / duration) * 100 : 0} onChange={seek}
              sx={{ flex: 1, mx: 0.5 }} aria-label="Seek" />
            <Typography variant="caption" color="text.secondary" sx={{ minWidth: 36 }}>{fmt(duration)}</Typography>

            <Tooltip title={muted ? 'Unmute' : 'Mute'}>
              <IconButton size="small" onClick={() => setMuted((m) => !m)}
                aria-label={muted ? 'Unmute' : 'Mute'}>
                {muted || volume === 0 ? <VolumeOffIcon fontSize="small" /> : <VolumeUpIcon fontSize="small" />}
              </IconButton>
            </Tooltip>
            <Box sx={{ width: 72, display: { xs: 'none', sm: 'block' } }}>
              <Slider size="small" value={muted ? 0 : volume * 100}
                onChange={(_, v) => { setVolume(v / 100); setMuted(false); }} aria-label="Volume" />
            </Box>
          </>
        )}
      </Stack>
    </Card>
  );
}
