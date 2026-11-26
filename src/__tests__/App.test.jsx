// @vitest-environment jsdom
/**
 * Regression test for Trello #240: a failed initial data load with nothing
 * cached used to look exactly like a brand-new account (zero subjects), which
 * walked a returning student into Onboarding and risked writing a duplicate
 * subject once the Pi came back. App.jsx must show a distinct "couldn't load"
 * screen instead, with a way to retry.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import App from '../App.jsx';

afterEach(cleanup);

const retryDataLoad = vi.fn();

// App.jsx pulls in pages that reach for Firebase (auth/social); none of that
// is under test here, and a real Firebase init throws on a fake API key.
vi.mock('../firebase.js', () => ({
  auth: {}, db: {}, googleProvider: {},
}));

vi.mock('../contexts/AuthContext.jsx', () => ({
  useAuth: () => ({ user: { uid: 'u1' }, loading: false }),
}));

let dataState;
vi.mock('../contexts/DataContext.jsx', () => ({
  useData: () => dataState,
}));

describe('App: failed data load vs a genuinely new account', () => {
  it('shows a retry screen, not Onboarding, when the load failed with zero subjects', () => {
    dataState = {
      ready: true, dataLoadError: true, retryDataLoad,
      settings: { onboarded: false }, subjects: [],
    };
    render(<MemoryRouter><App /></MemoryRouter>);

    expect(screen.getByText("Couldn't load your data")).toBeTruthy();
    expect(screen.queryByText(/pick your subjects/i)).toBeNull();

    fireEvent.click(screen.getByText('Try again'));
    expect(retryDataLoad).toHaveBeenCalledTimes(1);
  });

  it('still runs Onboarding for a real new account (no error, zero subjects)', () => {
    dataState = {
      ready: true, dataLoadError: false, retryDataLoad,
      settings: { onboarded: false }, subjects: [],
    };
    render(<MemoryRouter><App /></MemoryRouter>);

    expect(screen.queryByText("Couldn't load your data")).toBeNull();
  });
});
