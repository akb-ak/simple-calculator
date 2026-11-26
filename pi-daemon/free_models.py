"""Which OpenRouter models are free RIGHT NOW.

The AI proxy's allowlist used to be a hand-written list of `:free` model ids.
OpenRouter retires free variants without notice, and every retired one 404'd
until someone noticed and redeployed: in September 2026 both SPARK vision
models and three of the marking models went at once, and marking and vision
both died. The allowlist now comes from OpenRouter's public model catalogue,
refreshed every few hours, so a retired model drops out and a new free one is
picked up without a deploy.

The security property is unchanged: only models that cost nothing can be asked
for on the shared key. A model is allowed only if EVERY price OpenRouter lists
for it is zero AND it is a `:free` variant (or the `openrouter/free` router).
The price check alone would do; the suffix is a second lock in case a zero
price turns out to be a placeholder.
"""
import asyncio
import time

import aiohttp

CATALOGUE_URL = 'https://openrouter.ai/api/v1/models'
REFRESH_SECONDS = 6 * 3600
RETRY_SECONDS = 10 * 60      # after a failed catalogue fetch
DROP_SECONDS = 3600          # how long a model that 404'd stays out

# Preference, strongest/fastest for our prompts first. Only the ones that are
# live AND free survive; anything else free is appended after them, so this
# list going stale costs ordering, never availability.
# Checked against the live catalogue on 4 October 2026: 18 free models, of
# which `nex-agi/nex-n2.5-pro:free` and `inclusionai/ling-3.0-flash-vl:free`
# had been retired and are dropped from here. The two biggest free models
# (thinkingmachines/inkling*, 1M context) stay out — see _RESTRICTED, they 403
# from an ordinary API call.
#
# Gemma 4 31B keeps the top slot on marking because it is what has actually
# been marking students' answers, not because it is the largest: the bigger
# Nemotrons are plausibly stronger judges, but a slow one is a worse one here,
# since the proxy gives up at 95s (Cloudflare kills the request at 100). Moving
# the top slot should follow a measurement against real marked answers, not a
# parameter count.
TEXT_PREFERENCE = [
    'google/gemma-4-31b-it:free',
    'nvidia/nemotron-3.5-lightning:free',          # newest generation, 1M context
    'nvidia/nemotron-3-ultra-550b-a55b:free',      # largest usable free model
    'nvidia/nemotron-3-super-120b-a12b:free',
    'qwen/qwen3.8-27b:free',
    'openrouter/free',
]
VISION_PREFERENCE = [
    'google/gemma-4-31b-it:free',
    'google/gemma-4-26b-a4b-it:free',
    'qwen/qwen3.8-27b:free',
    'dots-studio/dots-3-note-preview:free',        # 512k context, reads images
    'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
    'openrouter/free',
]

# Used only until the first successful catalogue fetch. The router is the one
# id that has survived every free-tier reshuffle so far.
FALLBACK_TEXT = ['openrouter/free', 'google/gemma-4-31b-it:free', 'nvidia/nemotron-3-super-120b-a12b:free']
FALLBACK_VISION = ['openrouter/free', 'google/gemma-4-31b-it:free']

# Free, but classifiers rather than chat models: useless for marking.
_SKIP_WORDS = ('content-safety', 'guard')

# Free and listed, but they refuse ordinary API calls with a 403 ("only
# available on agentic harnesses"), so they are never usable from the app.
# A 403 like that also drops the model at runtime; this saves the first failure.
_RESTRICTED = {'thinkingmachines/inkling:free', 'thinkingmachines/inkling-small:free'}


def _is_free(m: dict) -> bool:
    mid = str(m.get('id') or '')
    if not (mid.endswith(':free') or mid == 'openrouter/free'):
        return False
    pricing = m.get('pricing') or {}
    if not pricing:
        return False
    try:
        return all(float(v or 0) == 0 for v in pricing.values())
    except (TypeError, ValueError):
        return False


def _ranked(ids: list, preference: list, size: dict) -> list:
    """Preference order first, then the rest biggest-context first."""
    first = [m for m in preference if m in ids]
    rest = sorted((m for m in ids if m not in first), key=lambda m: -size.get(m, 0))
    return first + rest


def classify(catalogue: dict) -> tuple:
    """Split OpenRouter's /models response into (text_models, vision_models).

    Pure, so it can be checked against a saved catalogue without the network.
    """
    text, vision, size = [], [], {}
    for m in catalogue.get('data') or []:
        mid = str(m.get('id') or '')
        if not _is_free(m) or mid in _RESTRICTED or any(w in mid for w in _SKIP_WORDS):
            continue
        arch = m.get('architecture') or {}
        if 'text' not in (arch.get('input_modalities') or []):
            continue
        if (arch.get('output_modalities') or ['text']) != ['text']:
            continue  # music/image generators that happen to be free
        size[mid] = int(m.get('context_length') or 0)
        text.append(mid)
        if 'image' in (arch.get('input_modalities') or []):
            vision.append(mid)
    return _ranked(text, TEXT_PREFERENCE, size), _ranked(vision, VISION_PREFERENCE, size)


_state = {'text': FALLBACK_TEXT, 'vision': FALLBACK_VISION, 'next': 0.0, 'live': False, 'at': None}
_dropped: dict = {}
_lock = asyncio.Lock()


async def _refresh() -> None:
    try:
        timeout = aiohttp.ClientTimeout(total=10)
        async with aiohttp.ClientSession(timeout=timeout) as session:
            async with session.get(CATALOGUE_URL) as resp:
                resp.raise_for_status()
                catalogue = await resp.json()
        text, vision = classify(catalogue)
        if not text:
            raise ValueError('catalogue listed no free text models')
        _state.update(text=text, vision=vision, live=True, at=time.time(),
                      next=time.time() + REFRESH_SECONDS)
    except Exception as exc:  # keep serving the last good lists
        print(f'[free_models] catalogue refresh failed, keeping previous lists: {exc}')
        _state['next'] = time.time() + RETRY_SECONDS


async def current() -> dict:
    """{'models': [...], 'vision_models': [...], 'live': bool}, refreshed as needed."""
    if time.time() >= _state['next']:
        async with _lock:
            if time.time() >= _state['next']:
                await _refresh()
    now = time.time()
    for mid, until in list(_dropped.items()):
        if until <= now:
            _dropped.pop(mid, None)
    keep = lambda ids: [m for m in ids if m not in _dropped]  # noqa: E731
    return {'models': keep(_state['text']), 'vision_models': keep(_state['vision']),
            'live': _state['live'], 'fetched_at': _state['at']}


def drop(model: str) -> None:
    """A model just refused through the proxy (402/404, or a 403 saying it is
    only available elsewhere): stop offering it now rather than waiting for the
    catalogue, which can lag, to catch up."""
    _dropped[model] = time.time() + DROP_SECONDS
