// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';

// Firebase is mocked out entirely: these tests are about what the form sends
// and what it shows, never about auth itself (that is Firebase's job).
const auth = vi.hoisted(() => ({
  emailSignIn: vi.fn(),
  emailSignUp: vi.fn(),
  resetPassword: vi.fn(),
}));
vi.mock('../../contexts/AuthContext.jsx', () => ({ useAuth: () => auth }));

import EmailAuthForm from '../EmailAuthForm.jsx';

afterEach(() => { cleanup(); vi.clearAllMocks(); });

const type = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const click = (name) => fireEvent.click(screen.getByRole('button', { name }));

describe('EmailAuthForm', () => {
  it('signs in with a trimmed email', async () => {
    auth.emailSignIn.mockResolvedValue({});
    render(<EmailAuthForm />);
    type('Email', '  pupil@school.org  ');
    type('Password', 'secret123');
    click('Sign in');
    await waitFor(() => expect(auth.emailSignIn).toHaveBeenCalledWith('pupil@school.org', 'secret123'));
  });

  it('explains a failed sign-in in plain English', async () => {
    auth.emailSignIn.mockRejectedValue({ code: 'auth/invalid-credential' });
    render(<EmailAuthForm />);
    type('Email', 'pupil@school.org');
    type('Password', 'wrongpass');
    click('Sign in');
    expect(await screen.findByText(/don't match/)).toBeTruthy();
  });

  it('holds new passwords to the minimum length without calling Firebase', () => {
    render(<EmailAuthForm initialMode="signup" />);
    type('Your name', 'Aoife');
    type('Email', 'aoife@school.org');
    type('Password', 'short');
    click('Create account');
    expect(auth.emailSignUp).not.toHaveBeenCalled();
    expect(screen.getByText(/at least 8 characters/i, { selector: '.MuiAlert-message' })).toBeTruthy();
  });

  it('asks for a name on sign-up, since friends see it', () => {
    render(<EmailAuthForm initialMode="signup" />);
    type('Email', 'aoife@school.org');
    type('Password', 'longenough1');
    click('Create account');
    expect(auth.emailSignUp).not.toHaveBeenCalled();
    expect(screen.getByText(/Add your name/)).toBeTruthy();
  });

  it('creates an account with the name, email and password', async () => {
    auth.emailSignUp.mockResolvedValue({});
    render(<EmailAuthForm initialMode="signup" />);
    type('Your name', ' Aoife ');
    type('Email', 'aoife@school.org');
    type('Password', 'longenough1');
    click('Create account');
    await waitFor(() => expect(auth.emailSignUp).toHaveBeenCalledWith('Aoife', 'aoife@school.org', 'longenough1'));
  });

  it('never reveals whether an account exists when resetting', async () => {
    auth.resetPassword.mockRejectedValue({ code: 'auth/user-not-found' });
    render(<EmailAuthForm initialMode="reset" />);
    type('Email', 'nobody@school.org');
    click('Send reset link');
    expect(await screen.findByText(/If there's an account for that email/)).toBeTruthy();
  });

  it('still shows reset problems that are about the request itself', async () => {
    auth.resetPassword.mockRejectedValue({ code: 'auth/invalid-email' });
    render(<EmailAuthForm initialMode="reset" />);
    type('Email', 'not-an-email');
    click('Send reset link');
    expect(await screen.findByText(/doesn't look like an email/)).toBeTruthy();
  });

  it('shows a genuine failure instead of pretending the email went', async () => {
    // The bug this guards: every reset error used to read as "on its way", so a
    // send that never happened looked exactly like one that did.
    auth.resetPassword.mockRejectedValue({ code: 'auth/operation-not-allowed' });
    render(<EmailAuthForm initialMode="reset" />);
    type('Email', 'pupil@school.org');
    click('Send reset link');
    expect(await screen.findByText(/isn't switched on/)).toBeTruthy();
    expect(screen.queryByText(/on its way/)).toBe(null);
  });

  it('moves between sign-in, sign-up and reset', () => {
    render(<EmailAuthForm />);
    fireEvent.click(screen.getByRole('button', { name: 'New here? Create an account' }));
    expect(screen.getByLabelText('Your name')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Already have an account? Sign in' }));
    fireEvent.click(screen.getByRole('button', { name: 'Forgot password?' }));
    expect(screen.queryByLabelText('Password')).toBe(null);
  });
});
