import SentimentVerySatisfiedIcon from '@mui/icons-material/SentimentVerySatisfied';
import SentimentSatisfiedIcon from '@mui/icons-material/SentimentSatisfied';
import SentimentNeutralIcon from '@mui/icons-material/SentimentNeutral';
import SentimentDissatisfiedIcon from '@mui/icons-material/SentimentDissatisfied';
import SentimentVeryDissatisfiedIcon from '@mui/icons-material/SentimentVeryDissatisfied';

/**
 * The 1-5 "how hard was that?" scale, shared by Practice and Stats.
 *
 * It used to be emoji, which render differently on every phone and look out of
 * place in the console design (Trello #195/#196). MUI's sentiment set maps one
 * to one onto what the faces meant, but as vectors that take the theme colour
 * and scale with the surrounding type.
 */
export const DIFFICULTY = [
  { v: 1, Icon: SentimentVerySatisfiedIcon, label: 'Easy' },
  { v: 2, Icon: SentimentSatisfiedIcon, label: 'OK' },
  { v: 3, Icon: SentimentNeutralIcon, label: 'Medium' },
  { v: 4, Icon: SentimentDissatisfiedIcon, label: 'Hard' },
  { v: 5, Icon: SentimentVeryDissatisfiedIcon, label: 'Brutal' },
];

/**
 * The face for a difficulty value, sized to sit inline with text. Rounds, so a
 * Stats average of 3.6 shows as "Hard". Renders nothing for a missing value
 * rather than a placeholder glyph.
 */
export function DifficultyFace({ v, fontSize = '1.1em', sx }) {
  const d = DIFFICULTY.find((x) => x.v === Math.round(Number(v)));
  if (!d) return null;
  const { Icon } = d;
  return (
    <Icon aria-label={d.label} titleAccess={d.label}
      sx={{ fontSize, verticalAlign: '-0.2em', ...sx }} />
  );
}
