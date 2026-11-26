/**
 * Lazily-loaded pages that survive a deploy.
 *
 * Every build renames the files a page is split into. A tab open when a deploy
 * lands asks for names that no longer exist, so opening any new page fails.
 * React.lazy reports that as "Cannot read properties of undefined (reading
 * 'default')" or "e._result is undefined", which is what students were
 * actually seeing on the crash screen, and nothing about those messages says
 * "your tab is out of date".
 *
 * So the retry lives here, at the import itself, where the real error is:
 * try once more in case it was a blip, and if it fails again reload to pick up
 * the current build. reloadForNewBuild() reloads at most once a minute, so a
 * genuinely broken deploy shows an honest error instead of looping.
 */
import { lazy } from 'react';
import { isStaleBuildError, reloadForNewBuild } from './staleBuild.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** React.lazy, but a failed chunk is retried and then recovered from. */
export function lazyPage(factory) {
  return lazy(() => factory().catch(async (first) => {
    try {
      await wait(350);
      return await factory();
    } catch (second) {
      if (isStaleBuildError(second) || isStaleBuildError(first)) reloadForNewBuild();
      throw second;
    }
  }));
}
