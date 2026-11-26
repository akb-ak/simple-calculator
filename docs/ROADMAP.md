# RevizeNAI — Product Roadmap (next 20 updates)

> Research-backed feature backlog. Ordered roughly by **impact ÷ effort** — the
> early items make the flagship spaced-repetition loop *actually work*; later
> items broaden the product. Each entry has: **why**, **what**, **where in the
> code**, and **acceptance criteria**.
>
> Guiding principle: the flagship feature is *adaptive spaced repetition keyed to
> real exam dates*. Everything that improves the accuracy of "what to revise
> today, for which exam" is highest priority. Everything else is secondary.

---

## Tier 1 — Make the flagship scheduling loop trustworthy (1–6)

### 1. Per-unit exam dates in the subject model — ✅ DONE (03b486f)
**Why:** The scheduler already resolves a topic's exam date from
`subject.units[].examDate` (`scheduler.js → effectiveExamDate`), but units were
never auto-populated and the spec curriculum's nested topics were collapsed to one
topic per unit, so the fallback never fired for real users.
**Done:** `seedTopicsForSubject` now expands nested unit→topics, tags each topic
with its parent unit (Unit N / AS n / A2 n), and auto-populates `subject.units`
(when ≥2 distinct units) so the existing per-unit date editor in
`SubjectEditDialog` lists them ready to date. User-set dates are preserved on
re-seed.
**Acceptance (met):** Adding an A-level subject seeds real topics tagged by AS/A2
unit and pre-lists those units in the edit dialog; setting a unit's date filters
that unit's topics out of the queue after the date (`buildTodayQueue` +
`forecastByDay` already honour `effectiveExamDate`).
**Remaining polish — ✅ DONE.** `deriveNotifications` now nudges separately when a
subject's units are only *partly* dated. The existing nudge only fired when a
subject had no date anywhere, so four units with one date looked handled while
three units' topics were scheduled with no exam to aim at. Units already sat are
excluded.

### 2. CCEA exam-timetable autofill — ✅ DONE
**Done:** `scraper/timetable_scraper.py` clears Cloudflare with patchright, pulls
the official CCEA GCSE + A-level timetable PDFs, AI-structures the rows, maps each
to a catalogue subject + `parentUnit()` tag, and uploads to a global `examDates`
collection keyed `{level}_{subjectSlug}__{unitSlug}`. `src/lib/examDates.js`
indexes it; `DataContext.seedTopicsForSubject` pre-fills each auto-populated
unit's `examDate` (and single-exam subjects' date) from it, tagged
`examSource: 'ccea-timetable'`. Onboarding step 2 pre-fills dates from the
timetable; SubjectManager shows a "from CCEA timetable — override" cue. Firestore
`examDates` read rule added (needs `firebase deploy --only firestore:rules`).
**To populate the data:** run `timetable_scraper.py` on the Pi (once a year, or
when CCEA publishes the next series).
**Acceptance (met):** adding an A-level subject auto-dates its units from the
official timetable with zero typing; every date is override-able.

### 3. A-level curriculum population (data, not code) — ✅ DONE (b735ee4 + manual Pi run)
**Done:** All 29 CCEA A-level subjects scraped, structured (names-only prompt to
avoid token overflow on large specs like Biology), and uploaded. Firestore now has
29 A-level curricula docs with AS/A2 units and real topic names + 683 flashcard
decks. Key fixes: `SPEC_PDF_OVERRIDES` for Sports Science, names-only structure
extraction for Biology/Environmental Technology/Technology and Design.
**Acceptance (met):** 29/29 A-level subjects in `curricula`; Biology confirmed
present; adding an A-level subject seeds real topics tagged by AS/A2 unit.

### 4. Topic-recognition QA harness — ✅ DONE
**Done:** `scraper/qa_curriculum.py` checks every generated subject against the
spec text it came from on two axes: **shape** (unit count, topic count, thinnest
unit — flags under-parsed specs like Health & Social Care's 1 unit/3 topics) and
**grounding** (what % of topic names are supported by words in the spec PDF —
catches AI-hallucinated topics). Emits `spec_output/qa_report.md` with a
red/green per-subject table + a "possibly-spurious topics" section, prints a
console summary, and `--strict` exits non-zero on any RED for CI-style gating.
**Acceptance (met):** one command prints a per-subject accuracy table; 🔴/🟡/🟢
makes regressions visible after a re-scrape.

### 5. "Why am I seeing this?" scheduling transparency — ✅ DONE (03b486f)
**Why:** Trust in the algorithm comes from explainability.
**Done:** `scheduler.priorityReasons()` mirrors `priorityScore`'s components;
Today queue cards render Overdue/Due/Weak/Hard/Exam chips under each topic.
**Acceptance (met):** every queued topic shows the human-readable reason it's there.

### 6. Confidence-rating UX pass on review — ✅ DONE (03b486f)
**Why:** The whole SR model hinges on rating quality and on users trusting it.
**Done:** ReviewDialog already had labelled buttons (Blank/Hard/OK/Good/Easy);
added a live projection of the next-review date for the selected rating
("you'll see this again tomorrow / in N days") via `review()`, so the scheduling
consequence is visible before saving.
**Acceptance (met):** ratings map unchanged to `review()`; users see words + the
concrete effect on their schedule.

---

## Tier 2 — Content depth & coverage (7–12)

### 7. Streamlined material uploader rollout — 🟡 `--report` DONE, migration pending
**Why:** `upload_materials.py` (new) replaces the 340-line `classify()` regex wall
with AI classification against the canonical catalogue — works for A-level with no
new rules.
**What:** Migrate remaining fact-file batches through it; deprecate
`process_local_factfiles.py`. Add a `--report` mode that writes the classification
table to CSV for spot-checking before generation.
**Where:** `pi-daemon/upload_materials.py`.
**Done:** `--report CSV` writes every classification decision (including skipped,
unclassified and filtered files) and implies `--dry-run`, so it is a check you run
*before* trusting a batch. Rows sort by confidence ascending and the console prints
the ten least-confident calls — the only practical way to spot-check 500 files.
**Remaining (data, not code):** migrate the remaining fact-file batches through it
and retire `process_local_factfiles.py`.
**Acceptance:** A mixed GCSE+A-level folder uploads in one command; misclassifications
< 5% on a 50-file sample — measurable now with `--report`.

### 8. Past-paper question bank for A-level — 🟡 CODE-READY, pending Pi data run
**Status:** No new code needed — `ccea_scraper.py` is level-agnostic (takes
`--level A-level`), the AI extraction (`aiScrapeQuestions`/`aiVisionScrapeQuestions`)
and the marker (`markWithAI`, with the #9 levels-of-response hardening) already
handle AS/A2 structure + longer essay marking. The remaining work is **running it
over A-level paper+MS PDFs** and uploading, exactly like the curriculum scrape.
**Run (Pi):** `python ccea_scraper.py PAPER.pdf MS.pdf --subject "Chemistry"
--level A-level --out chem.json` per paper, then upload via the daemon/admin path.
**Acceptance:** ≥3 years of A-level papers per core subject playable + AI-marked.

### 9. AI mark-scheme-grounded marking v2 — ✅ DONE
**Done:** `markWithAI` now numbers the mark-scheme points per part, requires the
examiner to return per-part `credited` (points earned) + `missed` (points lost)
arrays alongside the awarded mark, and to cite them in the explanation ("Awarded
2/3: gave X and Y but missed 'activation energy'"). A bracket guard clamps every
part to its mark total (so the question total can never exceed the paper bracket),
and full-marks parts report nothing missed. QuestionRunner's `PartFeedbackRow`
renders the credited (✓) / missed (✗) points point-by-point under each part.
**Acceptance (met):** marks never exceed the bracket; feedback cites MS points.

### 10. Spec-coverage heatmap — ✅ DONE (b7a5803)
**Done:** `CoverageHeatmap` on the Progress page — per-subject grid of topics
grouped by unit, coloured by recall strength (`perfAvg`); grey = never studied.
"Cold spots" filter isolates untouched topics; cells link to the topic.
**Acceptance (met):** one glance shows cold spots; clicking a cell jumps to it.

### 11. Note → flashcard generation in-app — ✅ ALREADY SHIPPED
**Done:** `NoteEditor` has a "Make flashcards" button and `NotesToCardsDialog`
turns selected notes into cards, deduped via `addFlashcards`.
**Polish backlog — ✅ ALREADY DONE.** `NotesToCardsDialog` generates per note and
passes `n.topic || n.title`, so cards land in the right coverage-heatmap cell.

### 12. Image-based questions & diagrams — ✅ DONE
**Done:** QuestionRunner already renders diagram/full-question snapshots
(`question.imageUrl`) and mark-scheme images (`question.msImageUrl`) inline. Added
`PhotoAnswerButton` — snap/upload a photo of handwritten working, OCR it via the
free vision model (`ocrImageToText`), and append the text to the answer box so it
flows straight into the AI marker. Wired into TextQuestion (short-answer/
translation) and WorkingQuestion (maths working). Only shows when a vision model
is available; pairs with the existing "Write with pencil" handwriting path.
**Acceptance (met):** a diagram question displays its image and accepts a
photographed answer.

---

## Tier 3 — Engagement & retention (13–17)

### 13. Streak & XP polish + push reminders — ✅ DONE client-side (bc2fbb2)
**Done:** `lib/reminders.js` + `useStudyReminder` fire one local Web Notification
per day when opted in, past the chosen hour, with topics due and not yet studied.
Settings toggle requests permission + hour slider.
**Backlog:** true *background* web-push (service worker + VAPID + push service)
so reminders fire when the app is closed.

### 14. Friends leaderboard & challenges v2 — ⏸ DEFERRED (needs 2-account testing)
**Why deferred:** unlike the other frontend items this is **cross-user** — a
head-to-head duel needs a new `challenges` collection, **Firestore security
rules**, and two live accounts to verify. It can't be built-and-confirmed without
that environment, so it's left for a dedicated pass rather than shipped unverified.
**Plan when picked up:** async score-challenge first (A sets a score on a shared
deck → B plays the same deck → result), avoiding fragile real-time sync; add
`challenges/{id}` rules (only the two participants read/write); surface in Friends.
**Acceptance:** two friends can run a head-to-head and see results.

### 15. Daily "smart mix" session — ✅ DONE (3f3ca9b)
**Done:** `lib/smartMix.js` assembles a time-boxed (15/25/45 min) interleaved
plan — due SR topics + weakest-box flashcard burst + soonest-exam past-paper
question — surfaced via `SmartMixDialog` behind a "Start today" button on Today.
**Acceptance (met):** one button produces a finishable mixed session sized to the
chosen minutes; each step links into its existing flow.
**Polish backlog:** track step completion across navigations to show progress.

### 16. Offline / PWA hardening — ✅ read-path DONE (d4251c4)
**Done:** DataContext caches the loadAll snapshot per uid and hydrates from it
instantly on sign-in (offline-first read); if the Pi is unreachable the cached
data stays on screen. `useOnlineStatus` + a Layout offline strip.
**Backlog:** offline *write* queue (deferred — creates depend on server-assigned
IDs, so blind replay is unsafe; needs a dedicated design) and a service-worker
app-shell cache for true installable-PWA offline boot.

### 17. Onboarding wizard v2 with goal setting — ✅ DONE (f5a4662)
**Done:** two-step onboarding — pick subjects, then set per-subject exam dates +
a daily study-time goal (`settings.dailyGoalMinutes`, which seeds the smart-mix
default). Dates flow into subject creation + topic seeding.
**Acceptance (met):** a new user finishes with subjects, exam dates, and a goal.

---

## Tier 4 — Platform & scale (18–20)

### 18. Pi backend resilience — ✅ CODE DONE, needs one run on the Pi
**Why:** This session proved the Pi is a single point of failure (SD/tunnel/uvicorn
all took it down).
**What:** systemd services (done), health-check cron that restarts on failure,
nightly SQLite backup to cloud storage, and a `/health` dashboard. Consider a
read-replica/export to Firestore as cold standby.
**Where:** `pi-daemon/` ops scripts, `server.py /health`.
**Done:** `/health` was `{ok: true}` unconditionally — which only proved the process
was accepting sockets, while every way this box has actually failed (read-only SD
card, full disk, corrupt DB) leaves uvicorn happily answering. It now reads the
database, checks disk headroom and reports backup age, returning **503** when
something is genuinely wrong. `backup_db.sh` takes a nightly snapshot via sqlite3
`.backup` (not `cp` — copying a live SQLite file gives you a torn database),
integrity-checks it before keeping it, gzips, and ages out after 14 days.
`healthcheck.sh` covers what systemd cannot: alive and listening but not serving.
It checks localhost so a broadband blip never restarts a healthy service, and a
503 reports rather than restarting, since a restart would just flap.
`setup_ops.sh` installs both as systemd timers (`Persistent=true`, so a backup
missed while the Pi was off runs on next boot).
**To activate (one command on the Pi):** `bash pi-daemon/setup_ops.sh`
**Still worth doing:** set `BACKUP_REMOTE` — backups currently sit on the same SD
card as the database they protect, which is not really a backup.
**Acceptance:** Killing uvicorn auto-recovers < 30s; nightly backup verifiable;
data restorable from backup.

### 19. CCEA spec-statement checklist per topic — ✅ DONE
> ⛔ **Multi-board support (AQA/Edexcel/OCR) is explicitly OUT OF SCOPE — CCEA only,
> permanently.** This slot was repurposed to a CCEA-specific feature.

**Done:** `SpecChecklist` on TopicHub renders the official CCEA "students should be
able to…" spec statements for the topic, generated on demand by
`generateSpecStatements` (grounded in the CCEA spec — names-only structure stripped
per-topic objectives, so they're produced per topic instead of stored). The student
ticks off what they've mastered; mastery persists on the topic
(`specStatements: [{ text, mastered }]`, schemaless on the Pi) with a progress bar
and a "Redo" regenerate that preserves existing ticks. CCEA-only by construction —
never references another board.
**Backlog:** feed `specStatements` mastery into the coverage heatmap (#10) and
predicted grade (#20) as a secondary signal (kept separate for now to avoid
perturbing the SR schedule).
**Acceptance (met):** each topic shows its CCEA spec statements; ticking them
tracks mastery; no non-CCEA board referenced.

### 20. Analytics & predicted-grade model — ✅ DONE (3c40089)
**Done:** `lib/predict.js` blends mark-weighted practice accuracy + topic recall,
coverage-penalised, mapped to approximate CCEA A-level/GCSE bands with confidence
+ trend; `PredictedGrades` card on Progress, labelled an estimate.
**Acceptance (met):** each subject shows a grade that moves with performance.

---

## Sequencing notes
- **Do 1–4 first.** They are what makes "exam-aware spaced repetition" real rather
  than nominal. Feature 3 is mostly *running existing tooling*; features 1–2 are
  the missing UI/data for the exam-date fallback the scheduler already supports.
- Features 7–9 are the content moat; they compound with every subject added.
- Features 18 is ops insurance — schedule it the moment real users depend on the Pi.
- Avoid building 13–17 before 1–6 are solid; engagement loops amplify a *correct*
  core, and amplify a broken one just as fast.

---

# Flagship II — the next-generation bets (21–25)

> Five "miles ahead of the curve" features that no other revision app has. Each
> leans on a moat **only RevizeNAI has**: total CCEA depth (every spec, unit, real
> exam date, and the past-paper + mark-scheme corpus) + an always-on Pi that can
> run heavy AI/cron work for free. Generic apps (Seneca, Quizlet, Save My Exams,
> Sparx) go a mile wide and an inch deep across every board, so they *structurally*
> can't build these. Build order recommendation at the bottom. CCEA only, always.

### 21. The Marks Engine — a grade-maximisation brain — ✅ CORE SHIPPED
**Done:** `src/lib/marksEngine.js` estimates **expected marks gained per session**
per topic = mark weight (unit-aware split of course marks) × headroom (recall +
practice-accuracy gap) × session-capture × exam-proximity × overdue-decay.
`MarksEngineBoard` ("// BIGGEST WINS") on Today ranks topics by it, with a
"≈ +N marks within reach" headline, per-reason tags, and 2-per-subject variety;
fully-mastered / past-exam topics drop off. Labelled an estimate.
**Backlog — ✅ DONE.** `gradeDial()` in `predict.js` shows how far the next grade is
and the shortest route to it ("A is 6 points away, these 3 topics cover it"), with
the topics ranked by the Marks Engine and linked through from the Predicted Grades
card. Built by re-running `predictGrades` over a simulated topic set with those
topics mastered, rather than a second scoring model that could drift from the
number already on screen. It says so when the next grade is out of reach from topic
mastery alone — past a point only exam practice moves it.
**Hook:** "Study *this* for 35 minutes and you'll gain the most marks before your
next exam." Ranked, with a number.
**What:** Replace the "what's due" home view with **marginal marks per minute** —
blend topic weighting (% of the paper, from the spec), measured weakness
(`predict.js` recall EMA + practice accuracy), exam proximity (`examDates`) and the
forgetting curve (`scheduler.js`) into an *expected-marks-gained* score per topic.
The whole app becomes a grade optimiser: "do X → +6 marks; it decays in ~3 weeks;
AS exam in 9 days → first."
**Where:** new `src/lib/marksEngine.js` over predict + scheduler + examDates; new
Today "biggest wins" board; a grade dial ("tracking a B → here are the 3
highest-leverage hours to an A").
**Why miles ahead:** nobody quantifies study-time → grade outcome.
**Acceptance:** home screen ranks actions by expected marks gained; the dial moves
as you study. **← recommended first build (mostly a scoring layer, no new data).**

### 22. Mock Exam Studio — generate, sit, examiner-grade a real-format CCEA paper — ✅ CORE SHIPPED
**Done:** `generateMockPaper` (in `ai.js`) authors an original CCEA-style paper
across the subject's highest-leverage topics (chosen by the Marks Engine #21) with
a realistic mark spread + mark schemes. `src/pages/MockStudio.jsx` (`/mock`, on the
Today launchpad) lets the student pick a subject + length (40/60/80), generates the
paper, sits it under a countdown timer via the existing QuestionRunner (AI-marked,
#9 point-by-point), then shows a result graded to an **estimated CCEA boundary**
(`gradeFromPercent`/`gradeBands`) with a boundary strip, XP, and the AI SessionReview.
Each question is recorded as a real attempt, so mocks feed stats + the Marks Engine.
**Backlog:** real diagram questions (needs the image pipeline), saved/resumable
mocks, and true historical grade boundaries instead of approximate bands.
**Hook:** "Your Biology AS1 is in 11 days. Sit a full, timed, exam-style paper built
from *your* weak spots — now."
**What:** Assemble a complete paper in the **actual CCEA structure** (sections,
command words, mark allocations, levels-of-response essays) weighted to the
student's weakest spec statements (#19), using `aiScrapeQuestions` + `markWithAI`
(now point-by-point) + the timetable (#2). Sit it under a countdown; get an
examiner report **mapped to a grade boundary** with MS-cited feedback.
**Where:** new `src/pages/MockStudio.jsx`, `src/lib/mockPaper.js`; reuse
QuestionRunner + paper corpus + grade boundaries.
**Why miles ahead:** competitors give static past papers; nobody generates
*personalised, real-format, timed mocks graded to a boundary.*
**Acceptance:** one tap → a timed, real-format paper tuned to weaknesses → a
predicted grade at the end.

### 23. The Oral Examiner — voice AI speaking exams + Feynman recall
**Hook:** Talk to it in French; it runs your AS1 Speaking exam (presentation +
conversation) and marks you on the real criteria.
**What:** Speech-in/speech-out AI that conducts CCEA speaking exams (French/Spanish/
Irish/German AS1 & A2-1) against the speaking mark scheme with pronunciation/fluency
feedback — a genuine zero-competition space. Generalise to **"Explain it back to
me"** voice active-recall for every subject (the AI catches the concept you fudged).
**Where:** new `src/components/OralExaminer.jsx`; Web Speech API / Whisper on the
Pi + TTS; extends the existing marking spine.
**Why miles ahead:** real spoken-exam practice with a marking examiner exists
nowhere; Feynman-by-voice is a learning-science cheat code.
**Acceptance:** a student does a full mock oral end-to-end and gets a criteria mark.

### 24. Crystal Ball — the CCEA question predictor — ✅ CORE SHIPPED
**Done:** `src/lib/crystalBall.js` mines the student's imported past-paper question
bank per subject for topic rotation (frequency × years-since-last-seen) and
question-type frequency, cross-referenced with their weakness (recall), to rank
topics "likely to come up" with a % + confidence. `src/pages/CrystalBall.jsx`
(`/crystal`, Today launchpad) shows the ranked board with "not seen since YYYY —
due back" and "you're weak here" flags and a clear probabilistic-aid disclaimer.
Client-side over data they already have — no Pi pass needed.
**Backlog:** a central multi-year CCEA corpus (`scraper/paper_analytics.py` →
`paperTrends`) so predictions work before a student imports their own papers.
**Hook:** "Based on 12 years of CCEA papers, these 6 topics are *due* this series —
and you're weak on 4 of them."
**What:** Mine the historical paper corpus for **topic-rotation + question-type
frequency** per unit, model the cycle (recent vs overdue), and surface
confidence-rated predictions for the upcoming series, cross-referenced with the
student's weaknesses. Question-spotting done rigorously, clearly labelled as a
probabilistic aid.
**Where:** new `scraper/paper_analytics.py` (corpus stats) → a `paperTrends`
collection; `src/pages/CrystalBall.jsx`.
**Why miles ahead:** no app does board-specific predictive analytics off a real
paper archive — and we own the archive.
**Acceptance:** a ranked "likely to come up" board per subject, tied to weaknesses.

### 25. Spec DNA — prerequisite knowledge graph + root-cause diagnosis
**Hook:** "You're not bad at electrolysis — you never mastered ionic bonding. Fix
*that* and three topics light up."
**What:** Model the CCEA spec as a **dependency graph** (statements/topics linked by
what they require), built once via AI over the spec text and stored on the Pi. When
the Marks Engine (#21) sees a weakness, trace *backwards* to the foundational gap
causing it and remediate the root, not the symptom. Pairs with the spec-statement
checklist (#19) — each ticked statement is a node.
**Where:** new `scraper/spec_graph.py` → a `specGraph` collection; consumed by
marksEngine + TopicHub ("unlocks" view).
**Why miles ahead:** true prerequisite adaptive learning (Knewton-grade) but
spec-grounded, not generic.
**Acceptance:** a weak topic shows its true prerequisite gap and routes you there.

**Flagship II build order:** **#21 first** (highest ROI, pure scoring layer, makes
every other feature more valuable) → **#22** (biggest demo) → **#23** (true
blue-ocean: speaking) → **#24** (marketing magnet) → **#25** (deepest moat, most
R&D). #21 and #25 are tightly coupled — the Marks Engine is what consumes the
knowledge graph.

---

## Where this actually stands

Everything buildable from this repo is done. What is left splits cleanly into
three kinds of thing, and none of it is blocked on more frontend work.

**Needs a run on the Pi (data or ops, no code missing):**
- **#3 / #8** — A-level past-paper corpus. `ccea_scraper.py` is level-agnostic and
  the marker already handles AS/A2 structure; this is running it over paper+MS PDFs.
- **#7** — migrate the remaining fact-file batches through `upload_materials.py`
  (use `--report` first).
- **#18** — `bash pi-daemon/setup_ops.sh`, then set `BACKUP_REMOTE`.
- **#24** — `paper_analytics.py` for a central multi-year corpus, so Crystal Ball
  works before a student imports their own papers.

**Needs an environment this session did not have:**
- **#14 Friends challenges** — cross-user by definition. Needs two live accounts and
  new Firestore rules to verify; shipping it unverified would be worse than not
  shipping it.

**Genuinely large, and deliberately not started rather than half-built:**
- **#23 Oral Examiner** — speech-in/speech-out MFL speaking exams. The blue-ocean
  feature, and the biggest single build left. Needs a Whisper/TTS decision on the Pi
  and the speaking mark schemes.
- **#25 Spec DNA** — the prerequisite knowledge graph. Deepest moat, most R&D, and
  tightly coupled to the Marks Engine that would consume it.
- **#16 offline writes / service worker** — the read path is done. A write queue is
  unsafe to replay blindly (creates depend on server-assigned IDs), and a
  service-worker app shell is the single easiest way to ship a bug users cannot
  clear. Both want a dedicated pass with real testing, not a polish sweep.
