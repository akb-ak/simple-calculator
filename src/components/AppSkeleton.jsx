import { Box, Skeleton, Stack, Container } from '@mui/material';

/**
 * Cold-start placeholder.
 *
 * The app used to show a bare centred spinner here. Data comes from a Raspberry
 * Pi over home broadband, so that spinner can sit there for a noticeable beat on
 * a phone signal — and a spinner tells you nothing about what is coming. This
 * mirrors the real HQ layout (top bar, launch button, stat row, plan rows) so
 * the page appears to assemble rather than pop, and nothing shifts when the
 * real content lands.
 *
 * MUI's Skeleton is used rather than a new dependency, and its own shimmer
 * already respects prefers-reduced-motion via MotionConfig-independent CSS.
 */
export default function AppSkeleton() {
  return (
    <Box sx={{ minHeight: '100dvh' }}>
      {/* top bar */}
      <Box sx={{ height: 52, px: 2, display: 'flex', alignItems: 'center', gap: 1,
        borderBottom: '2px solid', borderColor: 'divider' }}>
        <Skeleton variant="text" width={110} height={26} />
        <Box sx={{ flex: 1 }} />
        <Skeleton variant="rounded" width={54} height={26} />
        <Skeleton variant="rounded" width={26} height={26} />
        <Skeleton variant="rounded" width={30} height={30} />
      </Box>

      <Container maxWidth="md" sx={{ py: 3 }}>
        <Skeleton variant="text" width={190} height={16} />
        <Skeleton variant="text" width="62%" height={44} sx={{ mb: 2 }} />

        {/* "Start today" launcher */}
        <Skeleton variant="rounded" height={48} sx={{ mb: 2 }} />

        {/* stat row */}
        <Stack direction="row" spacing={1.25} sx={{ mb: 3 }}>
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} variant="rounded" height={70} sx={{ flex: 1 }} />
          ))}
        </Stack>

        {/* today's plan */}
        <Skeleton variant="text" width={130} height={18} sx={{ mb: 1.25 }} />
        <Stack spacing={1}>
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} variant="rounded" height={58} />
          ))}
        </Stack>
      </Container>
    </Box>
  );
}
