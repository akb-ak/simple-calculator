// @vitest-environment jsdom
/**
 * Trello #528: "move all the buttons and features of the your friends list
 * just to the leaderboard... and just remove the your friends list", plus a
 * pending indicator for a sent-but-not-accepted friend request. These check
 * the merge actually happened rather than just that the page still renders.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import Friends from '../Friends.jsx';

vi.mock('../../contexts/AuthContext.jsx', () => ({
  useAuth: () => ({ user: { uid: 'me', displayName: 'Me', email: 'me@example.com', photoURL: null } }),
}));
vi.mock('../../contexts/DataContext.jsx', () => ({
  useData: () => ({
    streak: 3, weeklyXp: 120, level: { level: 2 }, myStudyDays: ['2026-12-24'],
    subjects: [], flashcards: [],
  }),
}));
vi.mock('../../components/UsernameCard.jsx', () => ({ default: () => null }));
vi.mock('../../components/ChallengesPanel.jsx', () => ({ default: () => null }));
vi.mock('../../components/GroupsPanel.jsx', () => ({ default: () => null }));
vi.mock('react-router-dom', () => ({ useNavigate: () => () => {} }));

const FRIEND = { uid: 'friend1', name: 'Aoife', displayHandle: 'aoife_k', photo: null, streak: 5, weeklyXp: 40, weekKey: 'wk', level: 1 };
const PENDING = { uid: 'pending1', name: 'Cathal', displayHandle: 'cathal9', photo: null };

vi.mock('../../lib/social.js', () => ({
  watchFriendships: (me, cb) => {
    cb([
      { id: 'f1', users: [me, 'friend1'], status: 'accepted' },
      { id: 'f2', users: [me, 'pending1'], status: 'pending', requestedBy: me },
    ]);
    return () => {};
  },
  watchProfile: (uid, cb) => { cb({ displayHandle: 'me_h' }); return () => {}; },
  watchProfiles: (uids, cb) => { cb({ friend1: FRIEND, pending1: PENDING }); return () => {}; },
  findProfileByHandle: vi.fn(),
  sendRequest: vi.fn(),
  acceptRequest: vi.fn(),
  removeFriendship: vi.fn(),
  cachedFriendships: () => [],
  cachedProfile: () => null,
  ENCOURAGEMENTS: ['Nice one!'],
  sendEncouragement: vi.fn(),
  computeFriendStreak: () => 0,
}));

vi.mock('../../lib/blocks.js', () => ({
  watchBlockedUids: (uid, cb) => { cb(new Set()); return () => {}; },
  cachedBlockedUids: () => new Set(),
  blockUser: vi.fn(),
  reportUser: vi.fn(),
  REPORT_USER_REASONS: [{ id: 'spam', label: 'Spam' }],
}));

vi.mock('../../lib/challenges.js', () => ({
  createChallenge: vi.fn(),
  pickChallengeCards: () => [],
  challengeCardKey: () => null,
  challengeableCards: () => [],
  CHALLENGE_MIN_CARDS: 10,
}));

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('Friends / leaderboard merge (Trello #528)', () => {
  it('has no separate "Your friends" section', () => {
    render(<Friends />);
    expect(screen.queryByText('Your friends')).toBeNull();
  });

  it("shows a friend's actions (challenge, encourage, more) on their leaderboard row", () => {
    render(<Friends />);
    expect(screen.getByText('Aoife')).toBeTruthy();
    expect(screen.getByLabelText('Challenge Aoife to a quiz')).toBeTruthy();
    expect(screen.getByLabelText('Send encouragement to Aoife')).toBeTruthy();
    expect(screen.getByLabelText('More options for Aoife')).toBeTruthy();
  });

  it('shows a pending request, with a cancel button, in the add-friend dialog', () => {
    render(<Friends />);
    fireEvent.click(screen.getByLabelText('Add a friend'));
    expect(screen.getByText('Sent, waiting on them')).toBeTruthy();
    expect(screen.getByText('Cathal')).toBeTruthy();
    expect(screen.getByText('Pending')).toBeTruthy();
    expect(screen.getByLabelText('Cancel request to Cathal')).toBeTruthy();
  });

  it('marks the add-friend button itself while a request is pending', () => {
    render(<Friends />);
    // MUI's dot badge renders as an empty span sibling of the icon — just
    // confirm the button carries the badge's class rather than being bare.
    const btn = screen.getByLabelText('Add a friend');
    expect(btn.querySelector('.MuiBadge-dot')).toBeTruthy();
  });
});

describe('Friends / removeFriendship error feedback (Trello #532)', () => {
  it('surfaces a message when cancelling a pending request fails', async () => {
    const { removeFriendship } = await import('../../lib/social.js');
    removeFriendship.mockRejectedValueOnce({ code: 'unavailable' });
    render(<Friends />);
    fireEvent.click(screen.getByLabelText('Add a friend'));
    fireEvent.click(screen.getByLabelText('Cancel request to Cathal'));
    expect(await screen.findByText('Could not do that right now, check your connection and try again.')).toBeTruthy();
  });
});
