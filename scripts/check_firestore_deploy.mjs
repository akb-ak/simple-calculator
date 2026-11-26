#!/usr/bin/env node
/**
 * Is firestore.rules actually live?
 *
 * firestore.rules isn't part of the app build or CI — pushing to main
 * deploys the frontend in minutes, but a rules change only takes effect once
 * a human runs `firebase deploy --only firestore:rules`, by hand, on the Pi.
 * Every past rules change has correctly said so in its own commit/card
 * comment, but once that card moves to `done` the note is gone from the
 * board — so there has been no durable way to tell whether a merged rules
 * change (including a safeguarding fix) is actually protecting anyone.
 * (Trello "Track pending Firestore rules deploys so a safeguarding fix
 * doesn't silently stay unprotected".)
 *
 * This compares the current firestore.rules against `firestore-rules-deploy
 * .json` — a small, git-tracked marker a human updates (--mark-deployed,
 * below) right after an actual `firebase deploy`. Unlike a Trello card, the
 * marker can't silently vanish from the board: it just sits in the repo
 * until someone deliberately updates it.
 *
 * Usage:
 *   node scripts/check_firestore_deploy.mjs             — report status
 *   node scripts/check_firestore_deploy.mjs --ci         — report status as
 *     a GitHub Actions ::warning:: annotation when pending, exit 0 either
 *     way (informational only — a Pi deploy is a manual step nobody here
 *     can act on, so this must never fail the build that gates main)
 *   node scripts/check_firestore_deploy.mjs --mark-deployed — after running
 *     the real `firebase deploy --only firestore:rules`, record the current
 *     commit + rules hash as deployed
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const RULES_PATH = join(root, 'firestore.rules');
const MARKER_PATH = join(here, 'firestore-rules-deploy.json');

const sha256 = (text) => createHash('sha256').update(text).digest('hex');
const git = (args) => execSync(`git ${args}`, { cwd: root, encoding: 'utf8' }).trim();

function loadMarker() {
  try { return JSON.parse(readFileSync(MARKER_PATH, 'utf8')); }
  catch { return null; }
}

function main() {
  const args = process.argv.slice(2);
  const rulesText = readFileSync(RULES_PATH, 'utf8');
  const currentHash = sha256(rulesText);

  if (args.includes('--mark-deployed')) {
    const commit = git('rev-parse HEAD');
    const marker = {
      deployedCommit: commit,
      deployedSha256: currentHash,
      deployedAt: new Date().toISOString(),
      note: loadMarker()?.note || 'Updated by `node scripts/check_firestore_deploy.mjs --mark-deployed`.',
    };
    writeFileSync(MARKER_PATH, `${JSON.stringify(marker, null, 2)}\n`);
    console.log(`Marked firestore.rules as deployed at ${commit.slice(0, 7)} (${marker.deployedAt}).`);
    return;
  }

  const marker = loadMarker();
  const ci = args.includes('--ci');

  if (!marker) {
    const msg = 'No firestore-rules-deploy.json marker found — deploy status unknown.';
    console.log(ci ? `::warning::${msg}` : msg);
    return;
  }

  if (marker.deployedSha256 === currentHash) {
    console.log(`firestore.rules matches the last recorded deploy (${marker.deployedAt}). Nothing pending.`);
    return;
  }

  let commitList = '';
  try {
    commitList = git(`log --oneline ${marker.deployedCommit}..HEAD -- firestore.rules`);
  } catch {
    commitList = '(could not list commits — the deployed commit may not be in this checkout\'s history)';
  }
  const lines = [
    `PENDING DEPLOY: firestore.rules has changed since the last recorded deploy (${marker.deployedAt}).`,
    commitList ? `Commits not yet live:\n${commitList}` : 'No commit range found, but the content hash differs.',
    'Run `firebase deploy --only firestore:rules` on a machine with real credentials, then '
      + '`node scripts/check_firestore_deploy.mjs --mark-deployed`.',
  ].join('\n');
  console.log(ci ? `::warning::${lines.replace(/\n/g, '%0A')}` : lines);
}

main();
