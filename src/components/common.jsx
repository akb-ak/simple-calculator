import {
  Chip, Box, Typography, Stack, alpha, Dialog, DialogTitle, DialogContent,
  DialogActions, Button,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import LocalFireDepartmentIcon from '@mui/icons-material/LocalFireDepartment';
import SchoolIcon from '@mui/icons-material/School';

/**
 * Confirmation for a destructive action.
 *
 * Replaces the native `confirm()` calls that were still guarding a few deletes.
 * A browser confirm is unstyled, ignores dark mode, can't say more than one
 * line, and on a phone renders as a system alert that reads like a security
 * warning from the browser rather than a question from the app (Trello #179).
 *
 * Note the inline "Confirm delete / Cancel" swap used in Practice is the right
 * pattern for a dense row; this is for the cases where the action is a whole
 * page or the consequence needs a sentence of explanation.
 */
/**
 * Strips a `<button>`'s default chrome back to nothing, for a click target
 * that needs to look like a `<Card>`/`<Box>` but must be a real button
 * underneath (`component="button" type="button"`) so it's focusable, in the
 * tab order, and reachable with Enter/Space.
 *
 * A plain `<Box onClick>`/`<Card onClick>` with `cursor: pointer` looks
 * clickable but is invisible to a keyboard, switch-access or screen-reader
 * user — the nav bar had exactly this bug once (Trello #180), and it kept
 * recurring elsewhere because that fix stayed local to Layout.jsx instead of
 * being reusable (Trello #242). Spread this onto the `sx` of any such element
 * alongside `component="button" type="button"`; add `display`/`width`/
 * `textAlign` overrides per call site as the layout needs.
 */
export const BUTTON_RESET = {
  appearance: 'none', background: 'none', border: 0, p: 0, m: 0,
  font: 'inherit', color: 'inherit', textAlign: 'inherit', cursor: 'pointer',
};

export function ConfirmDialog({
  open, title, body, confirmLabel = 'Delete', onConfirm, onClose,
}) {
  return (
    <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{title}</DialogTitle>
      {body && (
        <DialogContent>
          <Typography variant="body2" color="text.secondary">{body}</Typography>
        </DialogContent>
      )}
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button color="error" variant="contained" autoFocus
          onClick={() => { onConfirm(); onClose(); }}>
          {confirmLabel}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

const DIFF_COLOURS = ['#2E7D32', '#558B2F', '#F9A825', '#EF6C00', '#C62828'];
export const difficultyColour = (d) => DIFF_COLOURS[Math.max(1, Math.min(5, d || 3)) - 1];

export function DifficultyChip({ value, size = 'small' }) {
  const d = Math.max(1, Math.min(5, value || 3));
  const labels = ['Very Easy', 'Easy', 'Medium', 'Hard', 'Brutal'];
  return (
    <Chip
      size={size}
      label={labels[d - 1]}
      sx={{
        bgcolor: alpha(difficultyColour(d), 0.15),
        color: difficultyColour(d),
        fontWeight: 700,
        border: `1px solid ${alpha(difficultyColour(d), 0.3)}`,
      }}
    />
  );
}

export function TierChip({ tier, size = 'small' }) {
  if (!tier) return null;
  return (
    <Chip
      size={size}
      variant="outlined"
      label={tier}
      color={tier === 'Higher' ? 'primary' : 'secondary'}
    />
  );
}

export function OverdueChip({ days }) {
  if (!days || days <= 0) return null;
  return (
    <Chip
      size="small"
      color="error"
      icon={<LocalFireDepartmentIcon />}
      label={days === 1 ? '1 day overdue' : `${days} days overdue`}
    />
  );
}

export function EmptyState({ icon, title, subtitle, action }) {
  const theme = useTheme();
  const edge = theme.custom?.edge || theme.palette.divider;
  return (
    <Box sx={{
      textAlign: 'center', py: 6, px: 3,
      borderRadius: 1.5, border: `2px dashed ${edge}`,
      bgcolor: alpha(theme.palette.text.primary, 0.02),
    }}>
      <Box sx={{
        width: 64, height: 64, mx: 'auto', mb: 2, display: 'grid', placeItems: 'center',
        border: `2px solid ${edge}`, borderRadius: 1.5,
        boxShadow: `4px 4px 0 0 ${edge}`, bgcolor: 'background.paper',
      }}>
        {typeof icon === 'string'
          ? <Typography sx={{ fontSize: 30, lineHeight: 1 }}>{icon}</Typography>
          : <Box sx={{ color: 'text.disabled', display: 'grid', placeItems: 'center', '& svg': { fontSize: 30 } }}>{icon || <SchoolIcon />}</Box>}
      </Box>
      <Typography variant="h6" sx={{ color: 'text.primary', mb: 0.75, textTransform: 'uppercase', letterSpacing: '0.02em' }}>
        {title}
      </Typography>
      {subtitle && (
        <Typography variant="body2" color="text.secondary" sx={{ maxWidth: 360, mx: 'auto', lineHeight: 1.65 }}>
          {subtitle}
        </Typography>
      )}
      {action && <Box sx={{ mt: 3 }}>{action}</Box>}
    </Box>
  );
}

/**
 * Consistent section heading used across all pages — console style:
 * a mono `// LABEL` with a hard rule to the trailing action.
 */
export function SectionHeader({ children, action, sx }) {
  return (
    <Stack direction="row" alignItems="center" spacing={1.5} sx={{ mb: 1.25, ...sx }}>
      <Typography variant="subtitle2" sx={{ color: 'primary.main', whiteSpace: 'nowrap' }}>
        {'//'} {children}
      </Typography>
      <Box sx={{ flex: 1, height: 2, bgcolor: 'divider' }} />
      {action}
    </Stack>
  );
}
