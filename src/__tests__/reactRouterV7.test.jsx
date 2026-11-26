// @vitest-environment jsdom
/**
 * Regression coverage for the react-router-dom v6 -> v7 bump (Trello #250,
 * fixing GHSA-wrjc-x8rr-h8h6 and GHSA-337j-9hxr-rhxg). The app only uses
 * "Declarative mode" — HashRouter/Routes/Route/Link/Navigate and the
 * useNavigate/useLocation/useParams/useSearchParams hooks — never the v6.4+
 * data-router APIs (loaders, actions) that changed shape the most between
 * major versions, but nothing already exercised that surface end to end.
 * This drives every one of those primitives directly, independent of the
 * app's own Firebase-gated bootstrap (App.test.jsx covers that separately).
 */
import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';
import {
  MemoryRouter, Routes, Route, Link, Navigate,
  useNavigate, useLocation, useParams, useSearchParams,
} from 'react-router-dom';

afterEach(cleanup);

function Home() {
  const nav = useNavigate();
  return (
    <div>
      <p>Home</p>
      <Link to="/topic/abc123?tab=notes">Go to topic</Link>
      <button onClick={() => nav('/topic/xyz789')}>Navigate imperatively</button>
    </div>
  );
}

function Topic() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const location = useLocation();
  return (
    <div>
      <p>Topic id: {id}</p>
      <p>tab param: {params.get('tab') || '(none)'}</p>
      <p>pathname: {location.pathname}</p>
    </div>
  );
}

function App() {
  return (
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/topic/:id" element={<Topic />} />
      <Route path="/old-path" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

describe('react-router-dom v7 primitives this app relies on', () => {
  it('renders the matched route for the initial path', () => {
    render(<MemoryRouter initialEntries={['/']}><App /></MemoryRouter>);
    expect(screen.getByText('Home')).toBeTruthy();
  });

  it('Link navigates and carries query params, useParams/useSearchParams read them', () => {
    render(<MemoryRouter initialEntries={['/']}><App /></MemoryRouter>);
    fireEvent.click(screen.getByText('Go to topic'));
    expect(screen.getByText('Topic id: abc123')).toBeTruthy();
    expect(screen.getByText('tab param: notes')).toBeTruthy();
    expect(screen.getByText('pathname: /topic/abc123')).toBeTruthy();
  });

  it('useNavigate navigates imperatively', () => {
    render(<MemoryRouter initialEntries={['/']}><App /></MemoryRouter>);
    fireEvent.click(screen.getByText('Navigate imperatively'));
    expect(screen.getByText('Topic id: xyz789')).toBeTruthy();
  });

  it('Navigate redirects to another route', () => {
    render(<MemoryRouter initialEntries={['/old-path']}><App /></MemoryRouter>);
    expect(screen.getByText('Home')).toBeTruthy();
  });
});
