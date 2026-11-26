import { useState } from 'react';
import * as motion from 'motion/react-client';
import { AnimatePresence } from 'motion/react';
import {
  IconButton, Badge, Popover, Box, Stack, Typography, Button, Chip, Divider,
} from '@mui/material';
import NotificationsNoneIcon from '@mui/icons-material/NotificationsNone';
import CloseIcon from '@mui/icons-material/Close';
import { useNavigate } from 'react-router-dom';
import dayjs from 'dayjs';
import { useData } from '../contexts/DataContext.jsx';
import { KINDS, unreadCount, sortNotifications } from '../lib/notifications.js';

/**
 * Top-bar notification centre (Trello #132). Collects the exam nudge that used
 * to be a strip on HQ, streak reminders that previously had no in-app home, and
 * overdue work — all persisted on the Pi so read state follows the student
 * across devices.
 */
export default function NotificationBell({ sx }) {
  const nav = useNavigate();
  const { notifications, markNotificationRead, markAllNotificationsRead, dismissNotification } = useData();
  const [anchor, setAnchor] = useState(null);

  const list = sortNotifications(notifications || []);
  const unread = unreadCount(list);

  const open = (n) => {
    if (!n.readAt) markNotificationRead(n.id).catch(() => {});
    if (n.actionUrl) { setAnchor(null); nav(n.actionUrl); }
  };

  return (
    <>
      <IconButton size="small" onClick={(e) => setAnchor(e.currentTarget)} sx={sx} aria-label="Notifications">
        <Badge badgeContent={unread} color="error"
          slotProps={{ badge: { style: { fontSize: 9, height: 15, minWidth: 15 } } }}>
          <NotificationsNoneIcon sx={{ fontSize: 18 }} />
        </Badge>
      </IconButton>

      <Popover
        open={!!anchor} anchorEl={anchor} onClose={() => setAnchor(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
        slotProps={{ paper: { sx: { width: 340, maxWidth: '92vw', maxHeight: 420 } } }}
      >
        <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ px: 2, py: 1.25 }}>
          <Typography variant="subtitle2">Notifications</Typography>
          {unread > 0 && (
            <Button size="small" onClick={() => markAllNotificationsRead().catch(() => {})}>
              Mark all read
            </Button>
          )}
        </Stack>
        <Divider />

        {list.length === 0 ? (
          <Box sx={{ px: 2, py: 4, textAlign: 'center' }}>
            <Typography variant="body2" color="text.secondary">You are all caught up.</Typography>
          </Box>
        ) : (
          <Box sx={{ overflowY: 'auto' }}>
            <AnimatePresence initial={false}>
            {list.map((n) => {
              const kind = KINDS[n.kind] || {};
              return (
                <Stack component={motion.div} key={n.id} layout
                  initial={{ opacity: 0, x: 12 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, height: 0, marginTop: 0, marginBottom: 0, transition: { duration: 0.16 } }}
                  transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                  direction="row" alignItems="flex-start" spacing={1}
                  onClick={() => open(n)}
                  sx={{
                    px: 2, py: 1.25, cursor: n.actionUrl ? 'pointer' : 'default',
                    borderLeft: '3px solid',
                    borderLeftColor: n.readAt ? 'transparent' : `${kind.tone || 'primary'}.main`,
                    bgcolor: n.readAt ? 'transparent' : 'action.hover',
                    '&:hover': { bgcolor: 'action.selected' },
                  }}>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mb: 0.25 }}>
                      {kind.label && <Chip size="small" label={kind.label} color={kind.tone} variant="outlined"
                        sx={{ height: 17, fontSize: 10 }} />}
                      <Typography variant="caption" color="text.secondary">
                        {n.createdAt ? dayjs(n.createdAt).fromNow?.() || dayjs(n.createdAt).format('D MMM') : ''}
                      </Typography>
                    </Stack>
                    <Typography variant="body2" sx={{ fontWeight: n.readAt ? 400 : 600 }}>{n.title}</Typography>
                    {n.body && (
                      <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>{n.body}</Typography>
                    )}
                  </Box>
                  <IconButton size="small" aria-label="Dismiss"
                    onClick={(e) => { e.stopPropagation(); dismissNotification(n.id).catch(() => {}); }}>
                    <CloseIcon sx={{ fontSize: 14 }} />
                  </IconButton>
                </Stack>
              );
            })}
            </AnimatePresence>
          </Box>
        )}
      </Popover>
    </>
  );
}
