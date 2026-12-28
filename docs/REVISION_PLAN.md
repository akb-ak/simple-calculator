# RevizeNAI: plan to make it genuinely good for revision

**Card:** Trello #216 · **Written:** 19 September 2026 · **Status:** proposal for the team

**Shipped so far** (✅ in the tables below): S1 every card has an FSRS due date,
S2 topic priority follows the cards rather than the student's self-rating,
S3 intervals tighten in the three weeks before an exam, S4 new cards capped and
what's due surfaced on the subject page, S5 every review is logged on the Pi,
S6 subjects interleave by topic in a burst session, L1 planned sessions ask for
the answer instead of flipping a card, L2 a miss shows the right answer plus
`explanation`, C2 the deck quality gate, C3 a fact-check pass (built, not yet
run against real content — see its row), C4 the report-a-card button, C5/C6 the
cloze/mcq/exam/worked card types and their QA checks (built — the generator
barely writes any of them yet, a separate, tracked problem), C7 the subject
page shows spec coverage, M1 two starting streak freezes, M2 a real study-day
minimum, So2 the leaderboard resets weekly, So3 friend streaks, So4 "beat my
score" challenges, M3 streak repair, M7 (rest days plus the automatic
exam-week pause), L3 confidence rating plus the weekly calibration note, L4
the exam-technique trainer's per-point credited/missed breakdown, and M6 the
weekly recap. Content (§3) beyond the quality/fact-check gates — actually
regenerating every subject (C1) — is the open half. Notes → cards and Mock
Studio/Crystal Ball, both mentioned as live further down in this document,
were since removed (`b5b463b`, `515cbcb`) — see their sections below.

The brief asked for research, an audit of every feature, and a plan covering content,
scheduling, effective and fun learning, social features and streaks, with content as
the top priority. This document is all four: what the research says works, what the
app does today (with file references), what to change, in what order, and how we will
know it worked.

---

## 0. The short version

The app's structure is good: a daily plan, spaced repetition, past-paper marking,
streaks, XP and friends. What lets it down is that **the material is thin and the
memory model underneath it is weak**. A student can do everything the app asks and
still be revising too little of the spec, with cards scheduled by guesswork.

The six moves that matter most, in order:

1. **Regenerate the whole flashcard library** with the fixed generator, behind a quality
   gate, so no deck ships until it covers its spec (§3, C1–C3).
2. **Give every card its own schedule (FSRS)** instead of five boxes with no dates, and
   drive topic scheduling from how the student actually did rather than a self-rating
   (§4, S1–S3).
3. **Make recall the default**: typed and multiple-choice answers with proper feedback,
   not only self-marked flips (§5, L1–L3).
4. **Decide the past-papers question** (§8). The best-evidenced exam practice we could
   offer is blocked on a copyright call, not on code.
5. **Real reminders** (web push) and a **fairer streak**, so the habit survives a missed
   day (§7).
6. **Groups and weekly leagues** with friends, built for under-18s from the start (§6).

---

## 1. What the research says works

These are the findings the rest of the plan leans on. All are well replicated; sources
are listed at the end.

| Finding | What it means for us |
|---|---|
| **Practice testing** and **distributed practice** are the two techniques rated *high utility* in the largest review of study techniques (Dunlosky et al., 2013). Rereading and highlighting are rated low. | Every minute in the app should be retrieval, spaced out. Reading notes is the weakest thing we offer. |
| **Retrieval beats restudy** at delays that matter. Restudying wins at 5 minutes; testing wins clearly at 2 days and 1 week (Roediger & Karpicke, 2006). | Make students produce answers. Short-term "that felt easy" is misleading. |
| **The best gap depends on how far away the exam is.** It's roughly 20–40% of the time-to-test for a test a week away, and 5–10% for one a year away (Cepeda et al., 2008). | Scheduling must know the exam date, and tighten as it approaches. We already do the second half; the first half needs per-card timing. |
| **Interleaving works in maths.** In a randomised trial of 787 students, interleaved practice scored 61% vs 38% for blocked practice a month later (Rohrer et al., 2020). | Mixed-topic question sets, especially in maths and the sciences. |
| **Students misjudge what works.** 71% said massed study taught them most, when spacing did better (Kornell & Bjork, 2008). | Don't let self-ratings drive the schedule. Show students evidence of what they actually retain. |
| **Feedback after a test** raises later recall and removes errors picked up from wrong options (Butler & Roediger, 2008). | Every wrong answer gets the correct one and a short "why". Multiple choice without feedback can teach the wrong answer. |
| **Modern schedulers predict memory far better than SM-2.** FSRS beats SM-2's predictions for 99.6% of users in the open benchmark (~350M reviews), and simulations suggest 20–30% fewer reviews for the same retention. | Replace the box system with FSRS. It's open source and has a maintained JS library (`ts-fsrs`). |
| **Streak protection keeps people coming back.** Duolingo found two streak freezes beat one, three were no better, and giving new users two at the start improved retention. | Start students with two freezes. We currently make them earn the first one. |

---

## 2. Audit: what the app does today

### Content
- **Flashcard library:** the C1 regeneration described below is done, not open —
  the deck-writer routine has written decks for all 65 of 65 subject/levels, reading
  each spec's actual text rather than topic names (`scraper/spec_output/qa_decks_report.md`:
  1,742 decks, ~20,800 cards, 6–96 decks per subject). What's still thin or missing per
  subject is tracked on the board as it's found, not library-wide as this line used to
  say — nothing is currently open there; routine 4 opens its own `todo` card when it
  can't finish a subject (`docs/ROUTINE.md` §4).
- **Past papers:** the Pi scrapes them into the library (the Admin list is now past
  16,000 items), but since a8bfba3 the app delivers **decks only**
  (`DataContext.jsx`, `item.kind !== 'deck'`). Students see only papers they import
  themselves, so Practice is empty for most people. This was deliberate (copyright).
- **Quality control:** shipped (C2/C4 below). `scraper/qa_decks.py` scores every deck
  on spec coverage, duplicates, answer length and broken maths, and holds back anything
  that fails; `fact_check_decks.py` (C3) is built but has only just started running for
  real, one subject a day (§10). Students can report a bad card; three reports hide it
  until an admin reviews it.

### Scheduling
- **Topics** are scheduled by an SM-2 variant with exam compression, difficulty bias and
  a weak-topic bias (`lib/scheduler.js`). That part is thoughtful.
- But the input is **a 1–5 rating the student gives themselves** after a review
  (`ReviewDialog` → `recordReview`). How they actually did on the cards is ignored.
- **Cards** have no schedule at all: a Leitner box 1–5 and a `lastSeen` time
  (`FlashcardStudy.jsx`). Box 5 has no interval attached, so a "mastered" card can
  come up again immediately, and one in box 2 can go unseen for months.
- Topic scheduling and card results are **two separate systems** that don't inform
  each other.
- Good: the daily plan (`lib/todayPlan.js`, `lib/smartMix.js`) interleaves subjects,
  puts homework first, and explains why each item is there.

### Learning activities
- **Card modes:** flip (self-marked), quiz (multiple choice), write (typed) and match
  exist. Flip is the default in sessions, and it's the weakest of them.
- **AI marking** of past-paper answers, part by part, runs on free models through the
  Pi. It works, but depends on free-tier availability (50 requests a day on our key
  unless we buy $10 of credit, which raises it to 1,000).
- **Marks engine** (`lib/marksEngine.js`, used by Boss Round, Today's plan and
  `PredictedGrades.jsx`) ranks topics by likely marks, but **depends on imported
  past papers** — without papers it has little to say. Crystal Ball, which used
  to predict questions from it, was removed (`515cbcb`, 10 Dec), along with
  Mock Studio and its AI-written practice-question generator.
- **Photo answers** exist. **Notes → cards** was removed (`b5b463b`, 10 Dec) —
  it's no longer part of the app.

### Motivation
- **XP** is well designed: it rewards correct answers and mastery with diminishing
  returns, not time spent (`lib/xp.js`).
- **Streaks** have freezes, but they're *earned* (one per 7 days, max 2), so new
  students have none (`lib/stats.js`).
- **Reminders** only fire while the app is open in a tab (`lib/reminders.js`).
- Celebrations, level-ups and sounds exist.

### Social
- Usernames, friend requests, preset encouragements (no free text, which is right for
  under-18s), and an all-time XP leaderboard (`lib/social.js`, `Friends.jsx`).
- No groups, no shared goals, no challenges. An all-time board is dominated by early
  users, which discourages newcomers.

---

## 3. Content (top priority)

| # | What | Why | Where | Size |
|---|---|---|---|---|
| **C1** | **Re-run the generator for every subject** and upload. Start with A-level Maths as a pilot, check it by hand, then do the rest over several days (`--resume`). | The code fix is done; students won't see it until this runs. Deck top-up (dc7d8fc) delivers the new cards to existing students without losing progress. | Pi: `scraper/spec_scraper.py`, `generate_curriculum.py`, `upload_spec_curriculum.py` | Run time, not code |
| **C2** ✅ | **Deck quality gate.** Score every deck on: spec coverage (share of spec statements with at least one card), duplicate questions, answer length, and whether maths renders; only decks that pass upload. | We currently publish whatever the model returns. A gate turns "is the content good?" into a number we can track. | `scraper/qa_decks.py` (the deck-level gate; `qa_curriculum.py` checks the curriculum structure, a separate thing), `upload_spec_curriculum.py` | M |
| **C3** ✅ | **Second-pass fact check.** A model call checks each card's answer against that topic's spec excerpt and flags anything unsupported or wrong; flagged decks are held back the same way a failed C2 check is. | Free models make confident mistakes. One wrong card, drilled 20 times, is worse than no card. | `scraper/fact_check_decks.py` (built 21 Sept; deliberately separate from the daily deck-writer/upload run since it spends a model call per deck — needs a human to run it once and read its report before the first real batch is trusted) | M |
| **C4** ✅ | **"Report this card"** button on every card. Reports go to the Pi; three reports hide a card for everyone until an admin reviews it. | Students are the best error-detectors we have, and it costs them one tap. | `FlashcardStudy.jsx`, `pi-daemon/server.py` (`/card-reports`), `CardReportsQueue.jsx` | S–M |
| **C5** ✅ | **Better card types** from the generator: cloze deletions for definitions, multiple choice with *plausible* distractors plus a one-line explanation, and short exam-style questions with mark-scheme-style answers. | Mixed formats are more engaging, and closer to what the exam actually asks. | Generator prompts + card schema (`type` field) | M |
| **C6** ✅ | **Maths and physics worked examples** with faded steps: full solution, then one step missing, then two, then none. | Novices learn problem types from worked examples faster than from practice alone. Flashcards are poor at procedures. | New card type + generator | L |
| **C7** ✅ | **Coverage view for students:** "You have cards for 84% of your Biology spec." | Makes gaps visible, and gives students a reason to trust the app. | `SpecChecklist.jsx` already exists; wire in coverage | S |

**Measure:** decks passing the gate, cards per topic, and reported-card rate per 1,000
reviews (should fall over time).

---

## 4. Scheduling

| # | What | Why | Where | Size |
|---|---|---|---|---|
| **S1** ✅ | **FSRS for every card.** Store stability, difficulty, due date, reps and lapses per card; schedule each card on its own. Map Again/Got it to Again/Good; add Hard/Easy only in modes where they're meaningful. Convert existing boxes into starting stability so nobody loses progress. | Cards currently have no due dates. FSRS is the best-evidenced open scheduler and has a maintained JS library (`ts-fsrs`). | New `lib/fsrs.js` wrapper, `FlashcardStudy.jsx`, card fields on the Pi | L |
| **S2** ✅ | **Topics follow the evidence.** A topic's review date and "strength" come from its cards' predicted recall and from question marks. The self-rating becomes optional. | Students can't reliably judge what they know (§1). The two systems should be one. | `lib/scheduler.js`, `todayPlan.js`, `ReviewDialog` | M |
| **S3** ✅ | **Exam-aware target retention.** Aim for ~85% recall normally, rising to ~92% in the final three weeks before a unit's exam, and never schedule past the exam. | Matches the spacing research: gaps should shrink as the test approaches. The topic scheduler already caps at the exam date. | FSRS `request_retention` per subject/unit | S (after S1) |
| **S4** ✅ | **Daily load control:** a cap on new cards per day, and a forecast showing tomorrow's reviews before the student adds more. | Spaced repetition fails when the review pile explodes and students give up. | `todayPlan.js`, `CalendarView.jsx` | S |
| **S5** ✅ | **Log every review** (card, result, time taken, time since last review) on the Pi. | Needed to tune FSRS per student later, and it's the only honest way to measure whether the app works (§9). | `src/lib/reviewLog.js`, `reviewLogClient.js`, `pi-daemon/server.py` (`review_log` table, `/review-log/stats`) | S |
| **S6** ✅ | **Interleave within subjects** for maths and sciences: mixed question types in a set, not one topic at a time. | Strong randomised evidence for maths (§1). | `smartMix.js` | S |

---

## 5. Learning that works, and stays fun

| # | What | Why | Where | Size |
|---|---|---|---|---|
| **L1** ✅ | **Recall by default.** Sessions start in typed or multiple-choice mode; flip becomes a quick-review option. Typed answers are checked locally first (`answerCheck.js`), with AI as a fallback for longer answers. | Producing an answer beats recognising one, and removes self-marking bias. | `Session.jsx`, `FlashcardStudy.jsx` | M |
| **L2** ✅ | **Feedback on every miss:** the right answer, one line on why, and the card comes back later in the same session (the re-queue already exists). | Feedback is what makes testing safe (§1). | Card schema `explanation` field (from C5) | S |
| **L3** ✅ | **Confidence before reveal:** "sure / think so / guessing". Show a weekly calibration note: "You were sure and wrong on 9 cards." | Confident errors, once corrected, tend to stick (the hypercorrection effect), and seeing your own calibration counters the illusion of knowing. | `FlashcardStudy.jsx`, Stats | S |
| **L4** ✅ | **Exam technique trainer:** command words (state, describe, explain, evaluate), with the marker showing which mark-scheme points were credited and which were missed. | GCSE and A-level marks are lost on technique as much as knowledge. AI marking already works part by part; the gap is showing the points. | `marking.js`, `QuestionRunner.jsx` | M |
| **L5** | **Short, finishable sessions.** The default is 10–15 minutes with a clear end screen showing what was secured. The 15/25/45/60-minute options stay. | Finishing feels good; open-ended decks don't. | `todayPlan.js`, `SessionReview.jsx` | S |
| **L6** ✅ | **Weekly "boss round":** a mixed quiz across everything reviewed that week, with a score to beat next week. | Interleaved, cumulative retrieval dressed as a game. | `src/lib/bossRound.js`, `src/pages/BossRound.jsx`, routed at `/boss-round`, tile in `More.jsx` | M |

---

## 6. Friends and groups (built for under-18s)

**Safeguarding rules for everything here:** no free-text messages between students
(keep preset encouragements), block and report on every profile, groups joined only by
code, private by default, and nothing that reveals school or location.

| # | What | Why | Size |
|---|---|---|---|
| **So1** | **Study groups by join code** (a class, or friends). Group page: this week's XP, who has studied today, a shared goal ("300 cards this week"). | Shared goals and visibility are what make social features actually drive studying, rather than just a scoreboard. | M |
| **So2** ✅ | **Weekly leagues** instead of an all-time board: XP resets every Monday, among friends or a group. | All-time boards are won by whoever joined first; a weekly reset gives everyone a fresh chance. | S |
| **So3** ✅ | **Friend streaks:** a shared streak that grows when both of you study on the same day. | Mutual accountability, with a gentle nudge ("Aoife has studied, keep your streak alive"). | S |
| **So4** ✅ | **Challenges:** "beat my score" on the same 10 cards, played at different times. | Competition around the right activity (recall), with no chat needed. | M |
| **So5** | **Shared decks:** share your own deck with friends or a group, with the report button (C4) and an admin takedown. | Students' own notes are often the best material, and sharing spreads it. | M |
| **So6** (later) | **Teacher view** for a group: coverage and weak topics across the class. No individual answers without consent. | The route into schools. Needs a data-protection review first (§8). | L |

---

## 7. Streaks and rewards

| # | What | Why | Size |
|---|---|---|---|
| **M1** ✅ | **Start everyone with two streak freezes**, then keep earning more (max 2 held). | Duolingo's own testing: two beat one, three were no better, and starting new users with two helped (§1). We used to start at zero. `src/lib/stats.js`'s `FREEZE_START = 2`. | S |
| **M2** ✅ | **A study day needs a real minimum**, e.g. 10 reviews or one exam question, not just opening the app. | Keeps the streak honest, so it actually means revision happened. `src/lib/stats.js`'s `MIN_CARDS_FOR_STUDY_DAY = 10`. | S |
| **M3** ✅ | **Streak repair:** miss a day with no freeze and you can do a double session within 24 hours to restore it. | Losing a long streak is the biggest reason people quit; a way back keeps them. | S |
| **M4** ✅ | **Web push reminders** from the Pi (service worker + VAPID keys), at a time the student picks, only when work is due. | Reminders currently only work with the tab open, which is when they're least needed. Built 21 Sept (`public/sw.js`, `src/lib/push.js`, `pi-daemon/push_reminders.py`) — needs a human to generate real VAPID keys (`generate_vapid_keys.py`) and deploy before it actually sends anything. Exam countdowns aren't wired in yet. | M |
| **M5** | **Rewards tied to learning:** milestones for cards secured, topics mastered and predicted-grade gains, not time spent. | Matches the XP design, which already rewards mastery over grind. | S |
| **M6** ✅ | **Weekly recap:** "34 cards secured, 88% recall, Biology up to a predicted B." | Shows progress in the terms students care about, and the recall figure keeps us honest (§9). | S |
| **M7** ✅ | **Rest days and exam-week mode:** students choose rest days that don't break the streak; during exams, the streak pauses automatically. | Streak anxiety is real, and a revision app shouldn't punish a student for sitting an exam. | S |

---

## 8. Decisions only the team can make

1. **Past papers: DECIDED (20 September 2026), option (a).** Papers stay user-upload
   only, for copyright. The CCEA auto-scraper is gone: the Admin section, the client
   API and the Pi's paper pipeline were all removed, and the daemon refuses any
   paper job left in the queue. What's left to do is make importing one tap, from the
   official CCEA link per subject (`papersUrl` in `cceaSubjects.js`) plus
   drag-and-drop. Mock Studio, which used to generate AI-written practice
   questions clearly labelled as not real papers, was removed (`515cbcb`, 10
   Dec); the marks engine only has as much to work with as a student imports.
2. **AI budget.** A one-off $10 of OpenRouter credit raises our free-model allowance from
   50 to 1,000 requests a day. That makes marking reliable and the regeneration run
   (C1) days shorter. The per-minute cap of 20 stays either way.
3. **Teacher and school features (So6)** need a data-protection review before we build
   them.
4. **Who runs the Pi jobs** (C1 regeneration, the eGuide scraper) and how often.

---

## 9. How we'll know it's working

No third-party analytics; everything below comes from our own review logs on the Pi
(S5), consistent with the privacy notice.

| Metric | Why it matters | Target |
|---|---|---|
| **Recall at review:** the share of due cards answered correctly | The direct measure of whether spaced repetition is working | Stable at the target retention (85–92%) |
| **Spec coverage** of the library (C2) | Content quality | Over 90% of spec statements have a card, for every subject |
| **Reported cards per 1,000 reviews** | Content accuracy | Falling month on month |
| **Practice question marks over time,** per topic | Learning transfers to exam questions | Rising for topics in active review |
| **7-day and 30-day return rate** | Habit and motivation | Up after M1–M4 |
| **Daily reviews done vs due** | Whether the load is manageable | Due work mostly completed; no runaway backlog |

---

## 10. Order of work

This section originally phased the work over ten weeks; most of that phasing
is now done (✅ in §3/§4/§5/§7 says which), some of it out of order from how
it was planned here, because content turned out to need C1's pace fixed
before anything else mattered. What's left:

**Now: content is the real bottleneck**
- C1: the deck-writer routine has now written decks for all 65 of 65
  subject/levels (`deck_queue.py status`), and as of 29 November the library
  has actually reached students — `upload_spec_curriculum.py` was run
  against Firestore (curriculum ok=65 skip=0 error=0, decks ok=1733
  skip=0 error=0; Trello "Ship the regenerated flashcard library", comment
  2026-11-29). `upload_spec_curriculum.py` is still a manual Pi step with no
  automatic trigger, so a subject the deck-writer tops up after this point
  needs a human to re-run it for that subject; the deck-writer still has real
  gaps to go back and close in several subjects (their own `todo` cards
  track which).
- C3's fact-check gate is built but has never been run for real — its first
  batch needs a human to read the report before it's trusted the way C2 is.
- M4's web push needs a human to generate VAPID keys and deploy the Pi before
  it sends anything.
- §8.2 (AI budget) is still an open decision.

**Next: engagement**
- So1 groups, So5 shared decks

**Later**
- So6 teacher view (after the §8.3 review)

---

## Sources

- Dunlosky et al. (2013), *Improving Students' Learning With Effective Learning
  Techniques*, Psychological Science in the Public Interest 14(1).
  [APS summary](https://www.psychologicalscience.org/publications/journals/pspi/learning-techniques.html) ·
  [PubMed](https://pubmed.ncbi.nlm.nih.gov/26173288/)
- Roediger & Karpicke (2006), *Test-Enhanced Learning*, Psychological Science.
  [SAGE](https://journals.sagepub.com/doi/10.1111/j.1467-9280.2006.01693.x) ·
  [PubMed](https://pubmed.ncbi.nlm.nih.gov/16507066/)
- Cepeda, Vul, Rohrer, Wixted & Pashler (2008), *Spacing Effects in Learning: A Temporal
  Ridgeline of Optimal Retention*, Psychological Science 19.
  [SAGE](https://journals.sagepub.com/doi/10.1111/j.1467-9280.2008.02209.x) ·
  [PDF](https://laplab.ucsd.edu/articles/Cepeda%20et%20al%202008_psychsci.pdf)
- Rohrer, Dedrick, Hartwig & Cheung (2020), *A Randomized Controlled Trial of
  Interleaved Mathematics Practice*, Journal of Educational Psychology 112(1).
  [PDF](https://gwern.net/doc/psychology/spaced-repetition/2019-rohrer.pdf) ·
  [IES](https://ies.ed.gov/use-work/awards/efficacy-study-interleaved-mathematics-practice)
- Kornell & Bjork (2008), *Learning Concepts and Categories: Is Spacing the "Enemy of
  Induction"?*, Psychological Science.
  [PDF](https://web.williams.edu/Psychology/Faculty/Kornell/Publications/Kornell.Bjork.2008a.pdf)
- Butler & Roediger (2008), *Feedback enhances the positive effects and reduces the
  negative effects of multiple-choice testing*, Memory & Cognition 36.
  [Springer](https://link.springer.com/article/10.3758/MC.36.3.604)
- FSRS vs SM-2: [open benchmark](https://expertium.github.io/Benchmark.html) ·
  [ts-fsrs library](https://github.com/open-spaced-repetition/ts-fsrs)
- Duolingo streak freezes:
  [Lenny's Podcast summary, Jackson Shuttleworth](https://www.getrecall.ai/summary/lennys-podcast/behind-the-product-duolingo-streaks-or-jackson-shuttleworth-group-pm-retention-team)
- OpenRouter free-tier limits:
  [OpenRouter docs](https://openrouter.ai/docs/api_reference/limits)
