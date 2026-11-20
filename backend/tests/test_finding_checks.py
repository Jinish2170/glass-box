from evals.finding_checks import cited_evidence_is_real, no_duplicate_findings, numbers_in_digits, score_result


def finding(title="The page title is Rosa's Kitchen", ref="home.facts.title", value="Rosa's Kitchen", impact="Visitors know where they are.", fix="Keep it"):
    return {"area": "Clarity", "title": title, "evidence": {"ref": ref, "value": value}, "impact": impact, "fix": fix}


def result(*findings):
    return {
        "home": {"facts": {"title": "Rosa's Kitchen", "buttons": [{"text": "Book"}]}},
        "pages": [], "links": {"checked": 3}, "seo": {}, "speed": {},
        "findings": list(findings),
    }  # fmt: skip


def test_a_clean_result_passes_every_check():
    assert all(s.passed for s in score_result(result(finding(), finding("The first button says Book", "home.facts.buttons.0", {"text": "Book"}))))


def test_a_citation_that_no_longer_resolves_or_changed_fails():
    gone = cited_evidence_is_real(result(finding(ref="home.facts.nothing")))
    changed = cited_evidence_is_real(result(finding(value="Something else")))
    assert not gone.passed and "no longer resolves" in gone.explanation
    assert not changed.passed and "different value" in changed.explanation


def test_same_evidence_or_near_identical_titles_are_duplicates():
    same_ref = no_duplicate_findings(result(finding(), finding("Another angle on it")))
    same_title = no_duplicate_findings(result(finding("Checkout button is hard to find", "home.facts.title"), finding("The checkout button is hard to find", "home.facts.buttons.0", {"text": "Book"})))
    different = no_duplicate_findings(result(finding(), finding("The first button says Book", "home.facts.buttons.0", {"text": "Book"})))
    assert [s.failures[0]["finding"] for s in (same_ref, same_title)] == [1, 1]
    assert different.passed


def test_numbers_spelled_out_fail_but_the_pronoun_one_does_not():
    spelled = numbers_in_digits(result(finding(title="Seven images are slow"), finding(fix="Compress twenty-three images")))
    assert [f["finding"] for f in spelled.failures] == [0, 1]
    assert numbers_in_digits(result(finding(fix="Take one concrete step"), finding(title="7 images are slow"))).passed


def test_every_extra_citation_must_still_resolve_to_the_value_shown():
    good = finding() | {"also_cites": [{"ref": "home.facts.buttons.0", "value": {"text": "Book"}}]}
    stale = finding() | {"also_cites": [{"ref": "home.facts.buttons.0", "value": {"text": "Order"}}]}
    gone = finding() | {"also_cites": [{"ref": "home.facts.nothing", "value": 1}]}
    assert cited_evidence_is_real(result(good)).passed
    failed = cited_evidence_is_real(result(stale, gone))
    assert [f["finding"] for f in failed.failures] == [0, 1]
    assert "different value" in failed.explanation and "no longer resolves" in failed.explanation
