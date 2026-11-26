import { useEffect, useMemo, useState } from 'react';
import {
  Box, Card, CardContent, Typography, Stack, Chip, Button, Skeleton, alpha,
} from '@mui/material';
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome';
import StyleIcon from '@mui/icons-material/Style';
import DescriptionIcon from '@mui/icons-material/Description';
import { useNavigate } from 'react-router-dom';
import { useData } from '../contexts/DataContext.jsx';
import { aiConfigured, generatePaperReview } from '../lib/ai.js';

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

/** Loose two-way containment: "The carbon cycle" matches "carbon cycle and decomposition". */
function areaMatches(a, b) {
  const na = norm(a); const nb = norm(b);
  if (!na || !nb) return false;
  if (na.includes(nb) || nb.includes(na)) return true;
  // share at least two significant words
  const stop = new Set(['the', 'and', 'of', 'a', 'an', 'in', 'to', 'for', 'with']);
  const wa = new Set(na.split(' ').filter((w) => w.length > 2 && !stop.has(w)));
  const shared = nb.split(' ').filter((w) => wa.has(w));
  return shared.length >= 2 || (shared.length === 1 && shared[0].length >= 6);
}

/**
 * Post-session examiner review: an AI overview of what to improve, with links
 * to the flashcards and notes covering the weakest areas.
 *
 * @param {Array} results    [{n, title, unit, topic, awarded, total}]
 * @param {string} subjectName
 * @param {string[]} subjectIds  the session's subject ids (DA groups have several)
 * @param {string} paperLabel
 */
export default function SessionReview({ results, subjectName, subjectIds = [], paperLabel }) {
  const { topics, flashcards, notes } = useData();
  const nav = useNavigate();
  const [review, setReview] = useState(null);
  const [state, setState] = useState('loading'); // loading | ready | off | error

  // Deterministic fallback: areas ranked by marks lost.
  const lostByArea = useMemo(() => {
    const m = new Map();
    for (const r of results || []) {
      const area = r.topic || r.unit || r.title || 'General';
      const e = m.get(area) || { area, lost: 0, total: 0 };
      e.lost += Math.max(0, (r.total || 0) - (r.awarded || 0));
      e.total += r.total || 0;
      m.set(area, e);
    }
    return [...m.values()].filter((e) => e.lost > 0).sort((a, b) => b.lost - a.lost);
  }, [results]);

  useEffect(() => {
    let cancelled = false;
    if (!results?.length) { setState('off'); return undefined; }
    if (!aiConfigured()) {
      setReview({ overview: '', weakTopics: lostByArea.slice(0, 4).map((e) => e.area), strengths: [] });
      setState('ready');
      return undefined;
    }
    (async () => {
      try {
        const r = await generatePaperReview({
          subject: subjectName, level: null, paperLabel, results,
        });
        if (!cancelled) { setReview(r); setState('ready'); }
      } catch {
        if (cancelled) return;
        // AI unavailable — fall back to the deterministic ranking.
        setReview({ overview: '', weakTopics: lostByArea.slice(0, 4).map((e) => e.area), strengths: [] });
        setState('ready');
      }
    })();
    return () => { cancelled = true; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (state === 'off') return null;

  const subjectSet = new Set(subjectIds);
  const linksFor = (area) => {
    const topicDoc = topics.find((t) => subjectSet.has(t.subjectId) && areaMatches(t.name, area));
    const cardCount = flashcards.filter((f) => subjectSet.has(f.subjectId)
      && (areaMatches(f.topic, area) || areaMatches(f.unit, area))).length;
    const note = notes.find((n) => subjectSet.has(n.subjectId) && areaMatches(n.title, area));
    return { topicDoc, cardCount, note };
  };

  return (
    <Card sx={{ mt: 2, textAlign: 'left' }}>
      <CardContent>
        <Stack direction="row" alignItems="center" spacing={0.75} sx={{ mb: 1 }}>
          <AutoAwesomeIcon sx={{ fontSize: 18, color: 'primary.main' }} />
          <Typography variant="subtitle2" sx={{ color: 'primary.main' }}>
            Examiner review
          </Typography>
        </Stack>

        {state === 'loading' && (
          <Box>
            <Skeleton width="95%" /><Skeleton width="88%" /><Skeleton width="60%" />
          </Box>
        )}

        {state === 'ready' && (
          <>
            {review.overview && (
              <Typography variant="body2" sx={{ mb: 1.5, lineHeight: 1.65 }}>
                {review.overview}
              </Typography>
            )}

            {review.strengths?.length > 0 && (
              <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mb: 1.5 }}>
                <Typography variant="caption" color="text.secondary" sx={{ pt: 0.4 }}>Strong:</Typography>
                {review.strengths.map((s) => (
                  <Chip key={s} size="small" color="success" variant="outlined" label={s} />
                ))}
              </Stack>
            )}

            {review.weakTopics?.length > 0 && (
              <Box>
                <Typography variant="caption" sx={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.5, color: 'text.secondary' }}>
                  Focus next on
                </Typography>
                <Stack spacing={1} sx={{ mt: 0.75 }}>
                  {review.weakTopics.map((area) => {
                    const { topicDoc, cardCount, note } = linksFor(area);
                    return (
                      <Box key={area} sx={{
                        p: 1.25, borderRadius: 2,
                        bgcolor: (t) => alpha(t.palette.warning.main, t.palette.mode === 'dark' ? 0.1 : 0.06),
                        border: '1px solid', borderColor: (t) => alpha(t.palette.warning.main, 0.25),
                      }}>
                        <Typography variant="body2" sx={{ fontWeight: 600, mb: cardCount || note || topicDoc ? 0.75 : 0 }}>
                          {area}
                        </Typography>
                        <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
                          {topicDoc && (
                            <Button size="small" variant="outlined" startIcon={<StyleIcon />}
                              onClick={() => nav(`/topic/${topicDoc.id}`)}>
                              Revise{cardCount ? ` · ${cardCount} cards` : ''}
                            </Button>
                          )}
                          {!topicDoc && cardCount > 0 && (
                            <Chip size="small" icon={<StyleIcon />} label={`${cardCount} matching cards`} variant="outlined" />
                          )}
                          {note && (
                            <Button size="small" variant="outlined" startIcon={<DescriptionIcon />}
                              onClick={() => nav(`/note/${note.id}`)}>
                              Your note: {String(note.title || 'Untitled').slice(0, 28)}
                            </Button>
                          )}
                        </Stack>
                      </Box>
                    );
                  })}
                </Stack>
              </Box>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
