import asyncio
from pathlib import Path

from app.jobs import Job
from app.modes import ScanMode
from evals.run import diff, load_sites, markdown, scan_site

STOP_REASONS = {
    "invalid_url", "unsafe_url", "not_found", "unreachable", "tls_error", "too_many_redirects",
    "blocked", "page_not_found", "server_error", "http_error", "not_html",
}  # fmt: skip
TYPES = {"restaurant", "saas", "local_service", "ecommerce", "general"}
CONDITIONS = {
    "healthy", "redirect_chain", "404_homepage", "bad_tls", "bot_blocked", "very_slow", "huge_page",
    "no_robots_sitemap", "noindex", "non_english", "spa", "heavy_media",
}  # fmt: skip
SITE = {"name": "s", "url": "https://s.example", "expected_type": "general", "condition": "healthy",
        "expected_outcome": "incomplete"}  # fmt: skip
SCANNED = {
    "outcome": "incomplete", "final_url": "https://s.example/", "hops": [{}], "words": {"raw_html": 5, "in_browser": 9},
    "links": {"checked": 3, "problems": [{"url": "x"}], "counts": {"ok": 2, "broken": 1}},
    "seo": {"robots_txt": {"found": True}, "sitemap": {"found": False}, "indexing": {"noindex": False}},
    "speed": {"status": "checked", "source": "lighthouse", "lab": {"performance_score": 88}},
}  # fmt: skip


def scan(pipeline, site=SITE, timeout=None) -> dict:
    return asyncio.run(scan_site(site, ScanMode.QUICK, Path("/nonexistent"), pipeline, timeout))


def test_corpus_entries_are_well_formed_and_cover_every_type_and_condition():
    sites = load_sites()
    assert len(sites) >= 35
    assert len({s["name"] for s in sites}) == len(sites)
    for site in sites:
        assert site["url"].startswith(("http://", "https://")), site
        assert site["expected_type"] in TYPES, site
        outcome = site["expected_outcome"]
        assert outcome == "incomplete" or outcome.removeprefix("stopped:") in STOP_REASONS, site
    assert TYPES <= {s["expected_type"] for s in sites}
    assert CONDITIONS <= {s["condition"] for s in sites}


def test_finished_scan_is_summarized_into_the_tracked_facts():
    async def pipeline(job: Job) -> dict:
        await job.emit("step")
        return SCANNED

    record = scan(pipeline)
    assert record["outcome"] == "incomplete" and record["match"]
    assert record["words"] == {"raw_html": 5, "in_browser": 9}
    assert record["links"] == {"checked": 3, "problems": 1, "counts": {"ok": 2, "broken": 1}}
    assert (record["robots_found"], record["sitemap_found"], record["noindex"]) == (True, False, False)
    assert record["speed"] == {"status": "checked", "source": "lighthouse", "lab_score": 88, "reason": None}
    assert [message for _, message in record["events"]] == ["corpus: scanning https://s.example", "step"]


def test_stopped_scan_keeps_reason_and_evidence_and_is_compared_to_the_expectation():
    async def pipeline(job: Job) -> dict:
        return {"outcome": "stopped", "reason": "blocked", "message": "refused", "evidence": {"status": 403}}

    record = scan(pipeline)
    assert record["outcome"] == "stopped:blocked" and not record["match"]
    assert record["stop"] == {"message": "refused", "evidence": {"status": 403}}
    assert "words" not in record


def test_slow_and_crashing_scans_are_recorded_not_raised():
    async def slow(job: Job) -> dict:
        await asyncio.sleep(5)
        return SCANNED

    async def crash(job: Job) -> dict:
        raise RuntimeError("boom")

    timed_out = scan(slow, timeout=0.05)
    assert timed_out["outcome"] == "timeout" and timed_out["seconds"] < 1
    crashed = scan(crash)
    assert crashed["outcome"] == "error:RuntimeError" and "boom" in crashed["error"]


def test_diff_flags_outcome_changes_and_big_timing_changes_only():
    def rec(name: str, outcome: str, seconds: float) -> dict:
        return {"name": name, "outcome": outcome, "seconds": seconds}

    baseline = [rec("a", "incomplete", 60), rec("b", "incomplete", 60), rec("c", "incomplete", 1.0)]
    now = [rec("a", "stopped:blocked", 61), rec("b", "incomplete", 95), rec("c", "incomplete", 2.5), rec("d", "x", 1)]
    assert diff(now, baseline) == [
        "a: outcome incomplete -> stopped:blocked",
        "b: time 60s -> 95s",
        "d: new site (no baseline)",
    ]


def test_markdown_lists_every_site_and_explains_mismatches():
    async def stopped(job: Job) -> dict:
        return {"outcome": "stopped", "reason": "tls_error", "message": "bad certificate", "evidence": {}}

    async def scanned(job: Job) -> dict:
        return SCANNED

    records = [scan(scanned), scan(stopped, {**SITE, "name": "t"})]
    run = {"label": "x", "tier": "quick", "commit": "abc", "started_at": "now", "seconds": 1, "sites": records}
    text = markdown(run, ["t: outcome incomplete -> stopped:tls_error"])
    assert "| s | general | healthy | incomplete | incomplete | yes |" in text
    assert "| 5/9 | 1/3 | yes/no | checked 88 |" in text
    assert "- **t** expected `incomplete`, got `stopped:tls_error`: bad certificate" in text
    assert "- t: outcome incomplete -> stopped:tls_error" in text
