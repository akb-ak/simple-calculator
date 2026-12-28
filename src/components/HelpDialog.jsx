import { useState } from 'react';
import {
  Dialog, DialogTitle, DialogContent, DialogActions, Button, Box, Typography,
  Accordion, AccordionSummary, AccordionDetails, Stack, Chip,
} from '@mui/material';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import { FONT_MONO } from '../theme.js';

/**
 * Plain-English help.
 *
 * The app assumes a fair amount: that you know what spaced repetition is, that
 * a "Leitner box" means something, that the Marks Engine number is an estimate
 * and not a promise. A confident user infers it; everyone else concludes the
 * app is confusing and stops. This is the answer to the questions people
 * actually ask, in the words they would ask them.
 *
 * A dialog rather than a page on purpose — help you have to navigate away to
 * read is help you read instead of doing the thing you were stuck on.
 */

const FAQS = [
  {
    q: 'What do I actually do first?',
    a: `Add your subjects and your exam dates, then press "Start today" on the home page
        and work down the list. That list is the whole app: it decides what you revise and
        in what order. You do not have to plan anything yourself.`,
  },
  {
    q: 'Why is it showing me this topic?',
    a: `Every item on the plan carries small tags saying why, overdue, weak, hard, or an
        exam coming up. The schedule pulls forward whatever you are closest to forgetting
        and whatever is worth the most marks soonest.`,
  },
  {
    q: 'What is spaced repetition, in one sentence?',
    a: `Reviewing something just before you would have forgotten it, so each review buys
        you longer than the last. That is why a topic you rated "easy" disappears for a
        fortnight and one you rated "blank" comes back tomorrow.`,
  },
  {
    q: 'Which study mode should I use?',
    a: `Learn if you want the app to decide, it keeps going until every card is properly
        known. Flashcards to skim, Quiz to test recognition, Write to test whether you can
        actually produce the answer, Match for a fast warm-up. Write and Learn are harder
        and worth more, because producing an answer is what an exam asks for.`,
  },
  {
    q: 'Are the predicted grades real?',
    a: `No, they are estimates from your own practice marks and recall, and real CCEA
        boundaries move every year. Use them to see whether you are going up or down, and
        to pick what to revise next. Do not use them to decide you have done enough.`,
  },
  {
    q: 'Is the AI marking trustworthy?',
    a: `It marks against the real mark scheme and shows you which points it credited and
        which it thought you missed, so you can check its working. It is a good rehearsal,
        not a real examiner. If it looks wrong, it sometimes is.`,
  },
  {
    q: 'How do I find something?',
    a: `Press the search button in the top bar, or Ctrl+K (⌘K on a Mac), Ctrl+Space, or just
        the "/" key. It searches your subjects, topics, flashcards, past papers and
        homework all at once.`,
  },
  {
    q: 'I missed a day, have I lost my streak?',
    a: `Probably not. Once your streak is long enough it earns freezes, which cover the odd
        missed day automatically. If one is used the home page tells you, and how many you
        have left.`,
  },
  {
    q: 'Where does my work go? Can I get it back out?',
    a: `It syncs to our own server so it follows you between devices. You can download all
        of it as a file from You → Download my data, and delete all of it from the same
        page. See the privacy notice for who else sees what.`,
  },
  {
    q: 'Can other people see my work?',
    a: `No. Friends see only your name, photo, username, streak, XP and level, enough for
        the leaderboard. Your answers and marks are yours alone.`,
  },
  {
    q: 'It is not working / something broke',
    a: `Try reloading first. If it keeps happening, send it through Feedback, that goes
        straight to the people who build this, and it brings the technical details with it
        so we can find the fault without you having to describe it.`,
  },
];

const SHORTCUTS = [
  ['Ctrl / ⌘ + K', 'Search everything'],
  ['Ctrl + Space', 'Search everything'],
  ['/', 'Search everything'],
  ['Space', 'Flip the current flashcard'],
  ['→', 'Got it'],
  ['←', 'Again'],
  ['1-4', 'Pick a multiple-choice option (quiz, learn)'],
  ['Enter', 'Check a typed answer, then move on'],
];

export default function HelpDialog({ open, onClose }) {
  const [expanded, setExpanded] = useState(false);

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm" scroll="paper">
      <DialogTitle sx={{ pb: 1 }}>
        How this works
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
          The short answers. No jargon.
        </Typography>
      </DialogTitle>

      <DialogContent dividers>
        {FAQS.map((f, i) => (
          <Accordion key={f.q} disableGutters elevation={0}
            expanded={expanded === i} onChange={() => setExpanded(expanded === i ? false : i)}
            sx={{ '&:before': { display: 'none' }, borderBottom: '1px solid', borderColor: 'divider' }}>
            <AccordionSummary expandIcon={<ExpandMoreIcon />} sx={{ px: 0 }}>
              <Typography variant="body2" sx={{ fontWeight: 600 }}>{f.q}</Typography>
            </AccordionSummary>
            <AccordionDetails sx={{ px: 0, pt: 0 }}>
              <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.7 }}>
                {f.a}
              </Typography>
            </AccordionDetails>
          </Accordion>
        ))}

        <Typography variant="subtitle2" sx={{ mt: 3, mb: 1 }}>Keyboard shortcuts</Typography>
        <Stack spacing={0.75}>
          {SHORTCUTS.map(([key, what]) => (
            <Box key={`${key}-${what}`} sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
              <Chip size="small" label={key}
                sx={{ fontFamily: FONT_MONO, fontSize: '0.66rem', minWidth: 92 }} />
              <Typography variant="body2" color="text.secondary">{what}</Typography>
            </Box>
          ))}
        </Stack>
      </DialogContent>

      <DialogActions>
        <Button variant="contained" onClick={onClose}>Got it</Button>
      </DialogActions>
    </Dialog>
  );
}
