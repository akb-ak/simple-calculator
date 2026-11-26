import React from 'react';
import { reportError } from '../lib/errorReporter.js';
import { isStaleBuildError, reloadForNewBuild } from '../lib/staleBuild.js';

/**
 * Catches render errors so one broken component cannot white-screen the app.
 *
 * This is not hypothetical: a single mis-ordered const in DataContext rendered
 * the entire app blank, and a student hitting that has no console, no clue what
 * happened and no way back. React unmounts the whole tree on an uncaught render
 * error, so without this the fallback IS a blank page.
 *
 * Deliberately plain React with inline styles — if the theme or MUI is what
 * broke, the error screen must not depend on them to render.
 */
export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    // A tab open across a deploy asks for build files that no longer exist.
    // That isn't a bug in the page: reload once and the new files load.
    if (isStaleBuildError(error) && reloadForNewBuild()) return;

    // Feeds the same buffer the feedback button attaches to reports, so a
    // student pressing "send feedback" carries the stack with them.
    try {
      window.__feedbackErrors = window.__feedbackErrors || [];
      window.__feedbackErrors.push({
        t: Date.now(),
        msg: `Render crash: ${error?.message} ${info?.componentStack?.slice(0, 400) || ''}`,
      });
    } catch { /* never let the error reporter throw */ }
    // Also send it, so a white screen is something we find out about rather
    // than something we wait to be told about.
    reportError(error, 'render-crash', { componentStack: String(info?.componentStack || '').slice(0, 1500) });
    console.error('Render crash:', error, info);
  }

  render() {
    if (!this.state.error) return this.props.children;
    const stale = isStaleBuildError(this.state.error);

    const box = {
      maxWidth: 460, margin: '18vh auto', padding: 24,
      fontFamily: 'Inter, system-ui, sans-serif', textAlign: 'center',
      border: '2px solid #888', borderRadius: 10,
    };
    const btn = {
      padding: '10px 18px', margin: '0 6px', cursor: 'pointer', fontWeight: 700,
      border: '2px solid #888', borderRadius: 8, background: '#C6F432', color: '#111',
    };
    const ghost = { ...btn, background: 'transparent', color: 'inherit' };

    return (
      <div style={box}>
        <div style={{ fontSize: 34, marginBottom: 8 }}>⚠</div>
        <h2 style={{ margin: '0 0 8px' }}>
          {stale ? 'RevizeNAI has just been updated' : 'Something broke on this screen'}
        </h2>
        <p style={{ opacity: 0.75, lineHeight: 1.5, margin: '0 0 18px' }}>
          {stale
            ? 'This tab was open while a new version went out, so part of the page could not load. Your work is saved. Reload to pick up the new version.'
            : 'Your work is saved, this is a display problem, not lost data. Reloading usually fixes it.'}
        </p>
        <div>
          <button type="button" style={btn} onClick={() => window.location.reload()}>Reload</button>
          <button type="button" style={ghost} onClick={() => { window.location.hash = '#/'; window.location.reload(); }}>
            Back to home
          </button>
        </div>
        <details style={{ marginTop: 18, textAlign: 'left', opacity: 0.6 }}>
          <summary style={{ cursor: 'pointer', fontSize: 12 }}>Technical detail</summary>
          <pre style={{ fontSize: 11, whiteSpace: 'pre-wrap', overflowX: 'auto' }}>
            {String(this.state.error?.stack || this.state.error?.message || this.state.error)}
          </pre>
        </details>
      </div>
    );
  }
}
