#!/usr/bin/env node
// Trello CLI for the RevizeNAI board.
//
// Credentials: TRELLO_KEY / TRELLO_TOKEN environment variables (how the cloud
// routines get them), else .env.trello.local (gitignored). Never inline them
// in a command: they end up in shell history and transcripts.
//
//   node scripts/trello.mjs queue                 # cards waiting, priority order
//   node scripts/trello.mjs list <list>           # every card in one list, oldest first
//   node scripts/trello.mjs show <cardId>         # description + comments
//   node scripts/trello.mjs move <cardId> <list>  # list: todo|low|doing|done|inbox|audit
//   node scripts/trello.mjs comment <cardId> <text>
//   node scripts/trello.mjs add <list> <title>    # description from stdin
//   node scripts/trello.mjs content               # mirror deck progress onto the board

import { readFileSync } from 'node:fs';

import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BOARD = '6a257b97e00d0ac921313300';

export const LISTS = {
  todo: '6a257b97e00d0ac921313319',  // Claude: To Do
  low: '6a2c2c56395857a9e0259b9f',   // Claude: To Do — Low Priority
  doing: '6a257b97e00d0ac92131331a', // Claude Doing
  done: '6a257b97e00d0ac92131331b',  // Claude Done
  inbox: '6a5a278307829d82371ca6d9', // Feedback & Crash Reports (from app): student feedback + crash reports
  audit: '6aae7b92f46ee5c2bf47aaa4', // Claude: Audit Findings: written by the audit routine
  never: '6a2712a6c4a8baa8dd0db4fc', // never doing: declined cards
};

function creds() {
  if (process.env.TRELLO_KEY && process.env.TRELLO_TOKEN) {
    return { key: process.env.TRELLO_KEY, token: process.env.TRELLO_TOKEN };
  }
  let raw;
  try {
    raw = readFileSync(join(ROOT, '.env.trello.local'), 'utf8');
  } catch {
    throw new Error('No Trello credentials: set TRELLO_KEY and TRELLO_TOKEN, or create .env.trello.local.');
  }
  const env = Object.fromEntries(
    raw.split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'))
      .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
  );
  if (!env.TRELLO_KEY || !env.TRELLO_TOKEN) throw new Error('TRELLO_KEY / TRELLO_TOKEN missing from .env.trello.local');
  return { key: env.TRELLO_KEY, token: env.TRELLO_TOKEN };
}

async function api(path, { method = 'GET', params = {} } = {}) {
  const { key, token } = creds();
  const url = new URL(`https://api.trello.com/1/${path}`);
  for (const [k, v] of Object.entries({ ...params, key, token })) url.searchParams.set(k, v);
  const res = await fetch(url, { method });
  const body = await res.text();
  if (!res.ok) throw new Error(`Trello ${method} ${path} → ${res.status}: ${body.slice(0, 300)}`);
  return body ? JSON.parse(body) : null;
}

async function queue() {
  for (const [label, id] of [['Claude: To Do', LISTS.todo], ['Low Priority', LISTS.low], ['Claude Doing (in flight)', LISTS.doing]]) {
    const cards = await api(`lists/${id}/cards`, { params: { fields: 'name,id,dateLastActivity,url' } });
    console.log(`\n=== ${label} — ${cards.length} card(s) ===`);
    for (const c of cards) console.log(`  [${c.id}] ${c.name}`);
  }
  console.log('');
}

// Every card in one list, oldest first, with its last activity date.
async function listCards(list) {
  const target = LISTS[list];
  if (!target) throw new Error(`Unknown list "${list}". Use: ${Object.keys(LISTS).join(' | ')}`);
  const cards = await api(`lists/${target}/cards`, { params: { fields: 'name,id,dateLastActivity,pos' } });
  console.log(`=== ${list}: ${cards.length} card(s) ===`);
  for (const c of cards) console.log(`  [${c.id}] ${c.dateLastActivity.slice(0, 10)}  ${c.name}`);
}

async function show(id) {
  const card = await api(`cards/${id}`, { params: { fields: 'name,desc,url,idList' } });
  const comments = await api(`cards/${id}/actions`, { params: { filter: 'commentCard', limit: 20 } });
  console.log(`# ${card.name}\n${card.url}\n`);
  console.log(card.desc?.trim() ? `${card.desc}\n` : '(no description)\n');
  if (comments.length) {
    console.log('--- comments (newest first) ---');
    for (const c of comments) console.log(`[${c.date.slice(0, 10)}] ${c.memberCreator.fullName}: ${c.data.text}`);
  }
}

async function move(id, list) {
  const target = LISTS[list];
  if (!target) throw new Error(`Unknown list "${list}". Use: ${Object.keys(LISTS).join(' | ')}`);
  await api(`cards/${id}`, { method: 'PUT', params: { idList: target } });
  console.log(`Moved ${id} → ${list}`);
}

async function comment(id, text) {
  if (!text?.trim()) throw new Error('Comment text is required.');
  await api(`cards/${id}/actions/comments`, { method: 'POST', params: { text } });
  console.log(`Commented on ${id}`);
}

// Description comes from stdin so it can be multi-line without shell-quoting pain:
//   node scripts/trello.mjs add todo "Card title" < body.md
async function add(list, name) {
  const target = LISTS[list];
  if (!target) throw new Error(`Unknown list "${list}". Use: ${Object.keys(LISTS).join(' | ')}`);
  if (!name?.trim()) throw new Error('Card title is required.');
  const desc = process.stdin.isTTY ? '' : readFileSync(0, 'utf8');
  const card = await api('cards', { method: 'POST', params: { idList: target, name, desc, pos: 'bottom' } });
  console.log(`Created [${card.id}] ${card.name}\n${card.shortUrl}`);
}

// ── Content progress ────────────────────────────────────────────────────────
// One card per subject whose decks are written, mirrored from
// scraper/spec_output/flashcard_decks.json so a person can see how far the
// library has got without reading a 3MB JSON file.
//
// Deliberately DERIVED and never authoritative. The deck-writing routine picks
// its next subject from the decks committed on main (deck_queue.py), and it
// must keep doing that: a hand-edited or half-written Trello card that said
// "done" would make it skip a subject nobody has, and one that went missing
// would make it write a subject twice. That second failure is not
// hypothetical — it wasted three of the routine's first four runs. So this
// list can go stale without doing any harm, and re-running fixes it.
const PROGRESS_LIST = 'Content: library progress';

async function findOrCreateList(name) {
  const lists = await api(`boards/${BOARD}/lists`, { params: { fields: 'name,id' } });
  const found = lists.find((l) => l.name === name);
  if (found) return found.id;
  const made = await api('lists', { method: 'POST', params: { name, idBoard: BOARD, pos: 'bottom' } });
  console.log(`Created list "${name}"`);
  return made.id;
}

/** Per subject/level: decks and cards that publish, plus what was held back. */
function deckProgress(decks) {
  const by = new Map();
  for (const d of decks) {
    if (!d?.subject || !d?.level) continue;
    const key = `${d.level} · ${d.subject}`;
    const e = by.get(key) || { key, level: d.level, subject: d.subject, decks: 0, cards: 0, held: [] };
    if (d.qa === 'pass') {
      e.decks += 1;
      e.cards += (d.cards || []).length;
    } else {
      e.held.push(`${d.topic} — ${(d.qaIssues || []).join('; ') || 'held back'}`);
    }
    by.set(key, e);
  }
  return [...by.values()].sort((a, b) => a.key.localeCompare(b.key));
}

async function content() {
  const decks = JSON.parse(readFileSync(join(ROOT, 'scraper/spec_output/flashcard_decks.json'), 'utf8'));
  const rows = deckProgress(decks);
  const listId = await findOrCreateList(PROGRESS_LIST);
  const existing = await api(`lists/${listId}/cards`, { params: { fields: 'name,id,desc' } });
  const today = new Date().toISOString().slice(0, 10);

  for (const r of rows) {
    const name = `${r.key} — ${r.decks} decks · ${r.cards} cards`;
    const desc = [
      `Written from the CCEA spec by the deck-writing routine (docs/ROUTINE.md §4).`,
      `Last synced ${today}. Generated from scraper/spec_output/flashcard_decks.json`,
      `by \`node scripts/trello.mjs content\` — edit the decks, not this card.`,
      r.held.length ? `\n**Held back by the quality gate (${r.held.length}):**\n${r.held.map((h) => `- ${h}`).join('\n')}` : '\nNothing held back.',
      `\nPublishing to students is a separate step on the Pi (upload_spec_curriculum.py).`,
    ].join('\n');

    // Match on the subject, not the whole title: the counts in the title change
    // whenever a subject is redone, and that must update the card rather than
    // leave two cards claiming different totals for the same subject.
    const prior = existing.find((c) => c.name.startsWith(`${r.key} —`));
    if (!prior) {
      await api('cards', { method: 'POST', params: { idList: listId, name, desc, pos: 'bottom' } });
      console.log(`+ ${name}`);
    } else if (prior.name !== name || prior.desc !== desc) {
      await api(`cards/${prior.id}`, { method: 'PUT', params: { name, desc } });
      console.log(`~ ${name}`);
    } else {
      console.log(`= ${name}`);
    }
  }
  console.log(`\n${rows.length} subject-level(s) with decks written.`);
}

const [cmd, ...args] = process.argv.slice(2);
const run = {
  queue: () => queue(),
  list: () => listCards(args[0]),
  show: () => show(args[0]),
  move: () => move(args[0], args[1]),
  comment: () => comment(args[0], args.slice(1).join(' ')),
  add: () => add(args[0], args.slice(1).join(' ')),
  content: () => content(),
}[cmd];

if (!run) {
  console.error('Usage: trello.mjs queue | list <list> | show <id> | move <id> <list>'
    + ' | comment <id> <text> | add <list> <title>  (description read from stdin)'
    + ' | content'
    + `\nLists: ${Object.keys(LISTS).join(' | ')}`);
  process.exit(1);
}
run().catch((e) => { console.error(String(e.message || e)); process.exit(1); });
