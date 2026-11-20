"""The render health gate: stop on an error screen, never on a page that is merely small or unusual."""

from app.render import render_problem

NEXT_CRASH = "Application error: a client-side exception has occurred while loading jinish2170.github.io"


def visit(text="Welcome to Rosa's Kitchen. " * 40, words=None, dom_words=None, errors=(), broken=(), reloaded=()):
    return {
        "url": "https://site.example/",
        "facts": {
            "text": text,
            "word_count": len(text.split()) if words is None else words,
            "dom_word_count": len(text.split()) if dom_words is None else dom_words,
        },
        "problems": {"console_errors": list(errors), "failed_requests": [], "error_responses": []},
        "broken_assets": list(broken),
        "reloaded_after": list(reloaded),
    }


def test_a_healthy_page_passes():
    assert render_problem(visit(), html_words=200) is None


def test_a_framework_crash_screen_stops_the_scan_with_evidence():
    stop = render_problem(visit(text=NEXT_CRASH, reloaded=["503 https://site.example/app.js"]), html_words=1079)
    assert stop.reason == "render_failed"
    assert "error screen" in stop.message and "scan again" in stop.message
    assert stop.evidence["error_screen"].startswith("Application error") and stop.evidence["reloaded"] is True
    assert (stop.evidence["words_in_browser"], stop.evidence["words_in_html"]) == (10, 1079)


def test_own_files_still_failing_after_the_reload_stop_the_scan():
    stop = render_problem(visit(broken=["503 https://site.example/_next/app.js"]), html_words=200)
    assert stop.reason == "render_failed" and stop.evidence["failed_files"] == ["503 https://site.example/_next/app.js"]


def test_collapsed_text_with_script_errors_stops_the_scan():
    stop = render_problem(visit(text="Loading", errors=["Loading chunk 974 failed."]), html_words=1079)
    assert stop.reason == "render_failed" and "chunk 974" in stop.message


def test_collapsed_text_without_errors_is_not_a_failure():
    # A bot challenge the browser got past, or a page that hides its text behind a menu: unusual, not broken.
    assert render_problem(visit(text="Menu", errors=()), html_words=1079) is None


def test_a_small_page_cannot_collapse():
    assert render_problem(visit(text="Hi", errors=["some warning"]), html_words=40) is None


def test_a_page_that_recovered_on_reload_passes():
    assert render_problem(visit(reloaded=["503 https://site.example/app.js"]), html_words=200) is None


def test_a_menu_hidden_behind_a_button_is_not_a_collapse():
    # paulgraham.com on a phone: about 1,260 words of essay links sit in a hidden menu, so 35 words are on screen,
    # and the host's own loader script logs an error. Counting the hidden menu on both sides shows nothing missing.
    error = "Cannot read properties of undefined (reading 'combineResources')"
    assert render_problem(visit(words=35, dom_words=1290, errors=[error]), html_words=1299) is None
