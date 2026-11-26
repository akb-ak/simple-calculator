# RevizeNAI — AI model & API options report

**Question (Trello):** Is there a better AI model that is free with more tokens? Are
there ways to make the AI "last longer"? Are there cheap paid alternatives that would
improve things a lot for little money? Conclusion at the end.

**Date:** 2026-06-12
**Current setup before this change:** Groq free tier, `llama-3.3-70b-versatile`, single key.

---

## 1. What the app actually asks the AI to do

All AI work is JSON-in / JSON-out chat completion (no images required for the core
features):

| Feature | Call shape | Volume |
|---|---|---|
| Mark a paper answer part-by-part (`markWithAI`) | 1 call / question | high, bursty |
| Post-paper examiner review (`generatePaperReview`) | 1 call / paper | low |
| Flashcards from spec / notes (`generateFlashcards*`) | N calls (chunked) | medium, admin-side |
| Notes → questions (`generateNotesQuestions`) | N calls (chunked) | medium |
| Question-bank extraction from PDFs (`aiScrapeQuestions`) | many small windows | high, bursty |
| Topic seeding at onboarding (`generateTopics`) | 1 call / subject | low |
| MCQ option repair (`repairMcqOptions`) | 1 batched call | low |

So what we need from a provider: **good instruction-following on JSON output, a
generous free or near-free tier, and enough request throughput to mark a whole paper
without hitting a wall.** We do *not* need a frontier reasoning model — a solid 70B-class
instruct model marks GCSE answers fine.

## 2. The "AI runs out" problem

The complaint that the AI "stops lasting" is almost always **free-tier rate limiting**,
not model quality. Groq's free tier is fast but has tight daily request + per-minute
token ceilings, and a single model id means when that model is busy/limited, *everything*
stops. We already had a 3-model fallback inside Groq, but all three share the same Groq
account quota — when the account is limited, all three fail together.

Two levers make the AI "last longer":

1. **Spread load across many models/providers behind one key** so one model being rate-
   limited just rolls to the next (different upstream quota).
2. **Reduce calls** — batching, caching, and only calling the AI when the deterministic
   path is genuinely ambiguous (the scraper already does most marking without AI).

## 3. Options compared

### A. Groq (what we had)
- ✅ Fastest tokens/sec on the market; truly free.
- ✅ OpenAI-compatible, supports `response_format: json_object`.
- ❌ Small model catalogue (Llama / Gemma only).
- ❌ One account quota; daily limits hit quickly during a paper-marking burst.
- ❌ Models get decommissioned (we already lost two ids in 2025).

### B. OpenRouter — **free tier** ⭐
- ✅ **One key → dozens of models.** Free (`:free`) variants of Llama 3.3 70B,
  DeepSeek V3, Gemini 2.0 Flash, Qwen 2.5 72B, Mistral Small, etc.
- ✅ Built-in fallback: when one free model is busy we try the next, and each is a
  *different upstream provider's* quota — dramatically more headroom than a single
  account. This directly fixes the "AI runs out" issue.
- ✅ OpenAI-compatible — drop-in for our existing fetch code.
- ✅ Zero cost on the free tier; pay-as-you-go on the *same key* if we ever want a
  premium model, with no code change (just swap the model id).
- ⚠️ Free models have a shared daily cap per account (~50–1000 req/day depending on
  whether you've ever topped up $10). Fine for our scale; the multi-model chain spreads it.
- ⚠️ A couple of free models need the account's "model training / prompt logging"
  privacy toggle left ON (default). One account-settings click.

### C. Google AI Studio (Gemini) free tier
- ✅ Gemini 1.5/2.0 Flash free tier is generous and the models are strong + fast.
- ✅ Native vision (useful later for diagram-heavy paper extraction — see SPARK card).
- ❌ Different (non-OpenAI) SDK/endpoint shape → more code to maintain than OpenRouter,
  which already exposes Gemini behind the standard interface anyway.

### D. Cheap paid, if we ever want to spend a little
- **DeepSeek API direct:** ~$0.27 / 1M input, ~$1.10 / 1M output — astonishingly cheap;
  a whole paper marks for a fraction of a cent. Also reachable *through OpenRouter*.
- **Gemini 2.0 Flash paid:** ~$0.10 / 1M in, ~$0.40 / 1M out — cheapest strong general model.
- **GPT-4o-mini / Claude Haiku:** ~$0.15–$0.25 / 1M in — great quality, still cents per paper.

The headline: with our token volumes, even the "paid" options cost **single-digit
dollars per month** at heavy use. But we don't need to spend anything yet.

## 4. What I changed

Rewrote `src/lib/ai.js` to be **provider-agnostic with auto-detection from the key
prefix**:

- Paste an **OpenRouter** key (`sk-or-…`) → it uses the free-model chain above, rolling
  through models on rate-limit.
- Paste a **Groq** key (`gsk_…`) → legacy behaviour, unchanged.
- The Admin → "Examiner API key" card now detects and shows the provider live, links to
  the right console, and stores the provider alongside the key in Firestore.
- Optional `.env` overrides: `VITE_AI_PROVIDER`, `VITE_AI_MODEL`.

No other feature code changed — every existing call (`markWithAI`, `generateFlashcards`,
`aiScrapeQuestions`, …) now flows through the new provider layer transparently.

## 5. Conclusion / recommendation

**Switch the examiner key to OpenRouter (free tier).** It is the best option for us:

1. **Free**, like Groq, so no new cost.
2. **Fixes the "AI runs out" problem** structurally — one key spreads across many
   models and upstream quotas, with automatic fallback already wired in.
3. **More + better models** than Groq, and they won't all die at once when one id is
   deprecated.
4. **Future-proof:** if we ever want premium quality (DeepSeek/Gemini/Haiku) it's a
   one-line model-id change on the *same key and same code* — no migration.

**Action for the owner:** create a key at <https://openrouter.ai/keys>, paste it into
Admin → *Examiner API key*. The app auto-detects OpenRouter and everything (marking,
flashcards, paper review, extraction) runs on the free model chain immediately. Keep the
Groq key as a hot spare — pasting it back instantly reverts.

If we later want a small paid safety net, top up OpenRouter $10 once: it raises the free
daily ceiling **and** unlocks pay-as-you-go premium models on the same key for pennies.
