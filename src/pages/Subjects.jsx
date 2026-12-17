import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Box, Card, CardContent, Typography, Stack, Chip, Button, Avatar, alpha,
  Dialog, DialogTitle, DialogContent, IconButton,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import { useTheme } from '@mui/material/styles';
import StyleIcon from '@mui/icons-material/Style';
import QuizIcon from '@mui/icons-material/Quiz';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import AddIcon from '@mui/icons-material/Add';
// Subject icons are outlined (not filled) and sit on a flat tint of the subject's
// colour rather than a colour gradient — matches the flat alpha-tint pattern used
// for stat tiles elsewhere in the app (see SubjectHub's Stat component).
import MenuBookIcon from '@mui/icons-material/MenuBookOutlined';
import CalculateIcon from '@mui/icons-material/CalculateOutlined';
import AutoStoriesIcon from '@mui/icons-material/AutoStoriesOutlined';
import NatureIcon from '@mui/icons-material/NatureOutlined';
import ScienceIcon from '@mui/icons-material/ScienceOutlined';
import BoltIcon from '@mui/icons-material/BoltOutlined';
import HistoryEduIcon from '@mui/icons-material/HistoryEduOutlined';
import PublicIcon from '@mui/icons-material/PublicOutlined';
import TranslateIcon from '@mui/icons-material/TranslateOutlined';
import PaletteIcon from '@mui/icons-material/PaletteOutlined';
import MusicNoteIcon from '@mui/icons-material/MusicNoteOutlined';
import SportsIcon from '@mui/icons-material/SportsOutlined';
import AccountBalanceIcon from '@mui/icons-material/AccountBalanceOutlined';
import ComputerIcon from '@mui/icons-material/ComputerOutlined';
import TrendingUpIcon from '@mui/icons-material/TrendingUpOutlined';
import RestaurantIcon from '@mui/icons-material/RestaurantOutlined';
import PeopleIcon from '@mui/icons-material/PeopleOutlined';
import TheaterComedyIcon from '@mui/icons-material/TheaterComedyOutlined';
import EngineeringIcon from '@mui/icons-material/EngineeringOutlined';
import ChildCareIcon from '@mui/icons-material/ChildCareOutlined';
import LocalHospitalIcon from '@mui/icons-material/LocalHospitalOutlined';
import GavelIcon from '@mui/icons-material/GavelOutlined';
import FitnessCenterIcon from '@mui/icons-material/FitnessCenterOutlined';
import ConstructionIcon from '@mui/icons-material/ConstructionOutlined';
import PsychologyIcon from '@mui/icons-material/PsychologyOutlined';
import MovieIcon from '@mui/icons-material/MovieOutlined';
import AgricultureIcon from '@mui/icons-material/AgricultureOutlined';
import BrushIcon from '@mui/icons-material/BrushOutlined';
import EnergySavingsLeafIcon from '@mui/icons-material/EnergySavingsLeafOutlined';
import RoomServiceIcon from '@mui/icons-material/RoomServiceOutlined';
import WorkIcon from '@mui/icons-material/WorkOutlined';
import FlightIcon from '@mui/icons-material/FlightOutlined';
import DirectionsCarIcon from '@mui/icons-material/DirectionsCarOutlined';
import DesignServicesIcon from '@mui/icons-material/DesignServicesOutlined';

// First match wins, so anything whose name would also trip a broader rule has to
// come before it. The CCEA catalogue has several of these: "Moving Image Arts"
// and "Performing Arts" both contain "Art", and both halves of "Home Economics"
// contain "econ", which would otherwise make them business subjects.
const SUBJECT_ICON_MAP = [
  [/(math|maths|statistic)/i, CalculateIcon],
  [/(english lang|english lit|english)/i, AutoStoriesIcon],
  [/biology/i, NatureIcon],
  [/chemist/i, ScienceIcon],
  [/physics/i, BoltIcon],
  [/(double award|single award|combined science)/i, ScienceIcon],
  [/(history)/i, HistoryEduIcon],
  [/(geograph)/i, PublicIcon],
  [/(moving image|media|film|cinema)/i, MovieIcon],
  [/(drama|perform)/i, TheaterComedyIcon],
  [/(child dev|childcare)/i, ChildCareIcon],
  [/(food|cook|nutrition|catering|home econ)/i, RestaurantIcon],
  [/(french|spanish|german|italian|portuguese|mandarin|arabic|japanese|latin|irish|gaeilge|gaelic|modern lang|language)/i, TranslateIcon],
  [/(art|graphic|photography|fine art)/i, PaletteIcon],
  [/(craft|textile|pottery|ceramic)/i, BrushIcon],
  [/(music)/i, MusicNoteIcon],
  [/(physical educ|sport|PE\b)/i, SportsIcon],
  [/(fitness|gym)/i, FitnessCenterIcon],
  [/(religious|theology|\bRS\b|\bRE\b)/i, AccountBalanceIcon],
  [/(government|politic)/i, GavelIcon],
  [/(ict|comput|digital tech|software)/i, ComputerIcon],
  [/(business|account|finance|economic)/i, TrendingUpIcon],
  [/(sociology|social stud)/i, PeopleIcon],
  [/(psychology)/i, PsychologyIcon],
  [/(engineer|manufactur)/i, EngineeringIcon],
  [/(construction|build|carpent)/i, ConstructionIcon],
  [/(health|social care|life and health)/i, LocalHospitalIcon],
  [/(agricultur|land use|farm)/i, AgricultureIcon],
  [/(environment|sustainab)/i, EnergySavingsLeafIcon],
  [/(hospitality)/i, RoomServiceIcon],
  [/(life and work|employability|careers)/i, WorkIcon],
  [/(travel|tourism|leisure)/i, FlightIcon],
  [/(motor vehicle|automotive|road user)/i, DirectionsCarIcon],
  [/(technology and design|product design|\bdesign\b)/i, DesignServicesIcon],
];

// Never returns null: a subject with no rule gets the generic book rather than
// a bare initial, so the row reads as an icon set instead of a mixed bag.
function subjectIcon(name) {
  const match = SUBJECT_ICON_MAP.find(([re]) => re.test(name || ''));
  return match ? match[1] : MenuBookIcon;
}
import dayjs from 'dayjs';
import { useData } from '../contexts/DataContext.jsx';
import { daysBetween } from '../lib/dates.js';
import { TierChip, EmptyState, SectionHeader, BUTTON_RESET } from '../components/common.jsx';
import SubjectManager from '../components/SubjectManager.jsx';

// Soonest-exam-first ordering; subjects without an exam date sink to the bottom.
const examRank = (s) => (s.examDate ? daysBetween(dayjs(), s.examDate) : 99999);

// Dedicated subject browser. Subjects used to live on Home; the homepage is now
// focused on activity/progress/quick-actions, so the full per-subject list lives
// here, reached from the nav and the Home "Subjects" quick action.
export default function Subjects() {
  const nav = useNavigate();
  const theme = useTheme();
  const { subjects, topics, flashcards, questions, notes } = useData();
  const [manageOpen, setManageOpen] = useState(false);

  const countBy = (rows, key = 'subjectId') => {
    const m = {};
    for (const r of rows) m[r[key]] = (m[r[key]] || 0) + 1;
    return m;
  };
  const cardsBySubject = useMemo(() => countBy(flashcards), [flashcards]);
  const notesBySubject = useMemo(() => countBy(notes), [notes]);
  const topicsBySubject = useMemo(() => countBy(topics), [topics]);
  const papersBySubject = useMemo(() => {
    const m = {};
    for (const q of questions) {
      if (!q.subjectId) continue;
      (m[q.subjectId] = m[q.subjectId] || new Set()).add(q.paperId || 'unknown');
    }
    return Object.fromEntries(Object.entries(m).map(([k, v]) => [k, v.size]));
  }, [questions]);

  const orderedSubjects = useMemo(
    () => [...subjects].sort((a, b) => examRank(a) - examRank(b)), [subjects]);

  return (
    <Box>
      <SectionHeader sx={{ mb: 2 }} action={
        <Button size="small" startIcon={<AddIcon />} onClick={() => setManageOpen(true)}>Manage</Button>
      }>
        My subjects
      </SectionHeader>

      <Dialog open={manageOpen} onClose={() => setManageOpen(false)} fullWidth maxWidth="sm" scroll="paper">
        <DialogTitle sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          Manage subjects
          <IconButton size="small" aria-label="Close" onClick={() => setManageOpen(false)}><CloseIcon fontSize="small" /></IconButton>
        </DialogTitle>
        <DialogContent dividers>
          <SubjectManager />
        </DialogContent>
      </Dialog>

      {subjects.length === 0 ? (
        <EmptyState icon="📚" title="No subjects yet"
          subtitle="Add your CCEA subjects and everything, revision, cards and papers, lives in one place per subject."
          action={<Button variant="contained" onClick={() => setManageOpen(true)}>Add subjects</Button>} />
      ) : (
        <Stack spacing={1.25}>
          {orderedSubjects.map((s) => {
            const d = s.examDate ? daysBetween(dayjs(), s.examDate) : null;
            const count = (n, word) => (n ? `${n} ${word}${n === 1 ? '' : 's'}` : null);
            const bits = [
              count(topicsBySubject[s.id], 'topic'),
              count(cardsBySubject[s.id], 'card'),
              count(papersBySubject[s.id], 'paper'), // was "1 papers" (Trello #209)
              count(notesBySubject[s.id], 'note'),
            ].filter(Boolean);
            return (
              <Card key={s.id} component="button" type="button" sx={{
                ...BUTTON_RESET, display: 'block', width: '100%',
                transition: 'transform .15s, box-shadow .15s',
                '&:hover': { transform: 'translateY(-2px)', boxShadow: 5 },
              }} onClick={() => nav(`/subject/${s.id}`)}>
                <CardContent sx={{ display: 'flex', alignItems: 'center', gap: 1.5, py: '14px !important' }}>
                  {/* Colour avatar */}
                  {(() => {
                    const Icon = subjectIcon(s.name);
                    const colour = s.colour || theme.palette.primary.main;
                    return (
                      <Avatar sx={{
                        width: 44, height: 44, flexShrink: 0, borderRadius: 2.5, fontSize: '1rem', fontWeight: 800,
                        bgcolor: alpha(colour, 0.14),
                        border: `1.5px solid ${alpha(colour, 0.3)}`,
                        color: colour,
                      }}>
                        <Icon sx={{ fontSize: 22 }} />
                      </Avatar>
                    );
                  })()}
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap>
                      <Typography sx={{ fontWeight: 700, fontSize: '0.95rem' }} noWrap>{s.name}</Typography>
                      <Chip size="small" label={s.level} />
                      <TierChip tier={s.tier} />
                      {d != null && d >= 0 && (
                        <Chip size="small" color={d <= 14 ? 'error' : 'default'}
                          variant={d <= 14 ? 'filled' : 'outlined'} label={`${d}d`} />
                      )}
                    </Stack>
                    <Typography variant="caption" color="text.secondary" noWrap sx={{ mt: 0.25, display: 'block' }}>
                      {bits.length ? bits.join(' · ') : 'Tap to set up'}
                    </Typography>
                  </Box>
                  <ChevronRightIcon sx={{ color: 'text.disabled', fontSize: 20 }} />
                </CardContent>
              </Card>
            );
          })}
        </Stack>
      )}
    </Box>
  );
}
