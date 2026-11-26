# CCEA Past-Paper Scraper (deterministic, no AI)

Turns a CCEA **question paper PDF** + its **mark scheme PDF** into one structured
`questions.json` that the Revise app imports to build its practice question bank.
Pure parsing — pdfplumber for text + geometry, regex/heuristics for structure. No AI,
no language model, no network calls. Nothing is invented: every answer and mark comes
straight out of the official mark scheme.

## Install
```bash
cd scraper
python -m pip install -r requirements.txt      # Python 3.10+
```

## Use
```bash
python ccea_scraper.py PAPER.pdf MARKSCHEME.pdf \
    --subject "Spanish" --level GCSE --tier Higher \
    --subjectMode fuzzy \
    --out spanish_gsh32.json
```

`--subjectMode` sets how free-text answers are auto-marked in the app:

| mode | use for | behaviour |
|------|---------|-----------|
| `fuzzy`    | languages, humanities | token + edit-distance similarity, tolerant of typos |
| `presence` | sciences | each mark-scheme key term must be **present** (exact terminology) |
| `exact`    | maths    | answer must match exactly (after numeric/format normalisation) |

> ⚠️ **Only feed it standard English-medium papers** — not MV/modified-version and not
> Irish-medium. The filename and `--tier` you pass are recorded in the output.

## What it produces

```jsonc
{
  "meta": { "subject", "level", "tier", "unit", "paperCode", "year",
            "subjectMode", "totalMarks" },
  "questions": [{
    "n": 4, "title": "El medio ambiente", "type": "wordbank",
    "instruction": "...", "context": "<reading passage>",
    "options": [{ "label": "A", "text": "..." }],     // matching pool
    "optionLabels": ["A","B","C","D","E"],            // letters offered
    "wordbank": [{ "label": "A", "word": "lavavajillas" }],
    "parts": [{
      "part": "a", "stem": "Todo el mundo tiene que ____ el medio ambiente.",
      "options": [{ "label": "A", "text": "..." }],   // per-part (mcq)
      "marks": 1,
      "answer": {
        "raw": "D (preservar)",
        "points": [{ "marks": 1, "accept": ["D (preservar)", "D preservar", ...] }]
      }
    }],
    "marks": 6
  }]
}
```

**Detected question types** → how the app renders them:

| type | trigger | app interface | marking |
|------|---------|---------------|---------|
| `matching`    | "Empareja / Escribe la letra" + lettered list | tap-to-assign letters | exact letter |
| `mcq`         | "Tick / Pon una marca" + A/B/C options | radio buttons (recreated tick boxes) | exact letter |
| `wordbank`    | "Rellena los espacios" + word bank | **drag-and-drop** chips into gaps | exact letter/word |
| `translation` | "Translate … into English" | text box | per-point fuzzy |
| `gapfill`     | "Complete the sentences / Fill in the gaps" + `____` | inline text box | per-point fuzzy/presence |
| `short_answer`| "Answer the following questions" | text box | per-point fuzzy/presence |

Multi-mark answers are split into individually-creditable **points** (using inner
`[1]` tags, or `/`-separated marking points on a 2-mark line); `/`-alternatives and
`(optional)` clarifiers become accepted variants.

## Validation against the bundled sample

Running it on the provided `ExamplePaper.pdf` / `ExampleMarkScheme.pdf`
(GCSE Spanish Unit 3 Reading, Higher, GSH32) yields **12 questions / 60 marks**,
matching the paper, with every type classified correctly:

```
Q 1 matching     4 parts / 4 marks  El trabajo
Q 2 matching     6 parts / 6 marks  El tiempo libre
Q 3 mcq          8 parts / 8 marks  Mi dormitorio
Q 4 wordbank     6 parts / 6 marks  El medio ambiente
Q 5 translation  4 parts / 8 marks  New technology
Q 6 gapfill      3 parts / 3 marks  Voluntary work
Q 7 short_answer 3 parts / 3 marks  A charity event at school
Q 8 mcq          5 parts / 5 marks  The festival of El Correfoc
Q 9 gapfill      4 parts / 4 marks  Football
Q10 mcq          4 parts / 4 marks  Chores
Q11 short_answer 4 parts / 5 marks  Health and well-being
Q12 gapfill      4 parts / 4 marks  Robots in schools
```

## Honest limitations

The mark scheme is the source of truth for question/part counts, marks and answers,
so those are reliable. For the **paper-side recreation**:
* Vertical option lists, word banks, gap-fills, translations and short-answers parse
  cleanly.
* **Horizontal 3-column tick-box grids** (e.g. "A B C / fireworks. parades. markets.")
  and **image-only matching** questions keep their letters + correct answers, but the
  option *label text* may be blank or jumbled — fix these in seconds using the app's
  built-in **question editor** on the Import screen. The scraper never fabricates text
  to fill the gap.

After generating `questions.json`, import it in the app: **Practice → Import → choose
subject → upload JSON**.

## Maths papers + the in-app scraper

The shipping scraper lives in JS (`src/lib/scraper.js` + `src/lib/pdfExtract.js`) and runs
**inside the app** — you just upload the two PDFs (no JSON step). It handles **both**
mark-scheme formats:

* **Objective** (this Python CLI mirrors it): `N (x) answer [marks]`.
* **Maths**: `M`/`A`/`MA` codes + the far-right "available marks" column + worked
  solutions, with superscripts/fractions preserved (`m^6`, `5/8`, `cos77°`).

`test_js.mjs` validates the in-app scraper against both bundled samples:

```
node scraper/test_js.mjs ExamplePaper.pdf  ExampleMarkScheme.pdf Spanish     12 60   # PASS
node scraper/test_js.mjs MathsPaper.pdf     MathsMarkScheme.pdf   Mathematics 13 50   # PASS
```

(The Python CLI here covers the objective format; the maths format is implemented in the
JS scraper that ships in the app.)
