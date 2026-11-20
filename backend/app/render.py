"""Did the homepage actually render? Checked right after the visit, before links, speed and the AI review.

Auditing an error screen wastes the scan and reports things that aren't true about the site. A page counts as
broken when it shows a framework crash screen, when its own scripts or styles still fail after a reload, or when
the text in the page collapses far below what its HTML holds while the browser reports errors. Both sides count
every word, hidden menus included: a phone page that keeps its whole menu behind a button shows few words on screen
but is not broken. Text collapse alone is not enough either: a bot challenge can look the same.
"""

import re
from typing import Any

from .errors import ScanStopped

CRASH_SCREENS = re.compile(
    r"Application error: a (?:client|server)-side exception has occurred|Unhandled Runtime Error|"
    r"There was an error while hydrating|Minified React error #\d+",
    re.IGNORECASE,
)
CHUNK_ERRORS = re.compile(r"ChunkLoadError|Loading (?:CSS )?chunk \S+ failed", re.IGNORECASE)
COLLAPSE_RATIO = 0.15  # the browser shows under 15% of the words in the raw HTML
COLLAPSE_MIN_WORDS = 150  # pages smaller than this can't collapse meaningfully


def crash_text(text: str) -> str | None:
    match = CRASH_SCREENS.search(text)
    return match.group(0) if match else None


def render_problem(visit: dict[str, Any], html_words: int) -> ScanStopped | None:
    facts = visit["facts"]
    errors = visit["problems"]["console_errors"]
    broken = visit.get("broken_assets", [])
    words = facts["dom_word_count"]
    crash = crash_text(facts["text"][:3000])
    chunk = next((e for e in errors if CHUNK_ERRORS.search(e)), None)
    collapsed = html_words >= COLLAPSE_MIN_WORDS and words < html_words * COLLAPSE_RATIO

    if crash:
        cause = f'the page showed the error screen "{crash}"'
    elif broken:
        cause = f"the site's own files failed to load ({broken[0]})"
    elif collapsed and (chunk or errors):
        cause = f"its scripts failed ({(chunk or errors[0])[:120]}) and it showed {words} words instead of {html_words}"
    else:
        return None
    return ScanStopped(
        "render_failed",
        f"The page didn't load properly in a real browser, even after a reload: {cause}. We stopped here rather than "
        "audit an error screen. If the site works for you, scan again: this is often a short hosting hiccup.",
        {
            "url": visit["url"],
            "error_screen": crash,
            "failed_files": broken[:5],
            "browser_errors": errors[:3],
            "words_in_browser": words,
            "words_in_html": html_words,
            "reloaded": bool(visit.get("reloaded_after")),
        },
    )
