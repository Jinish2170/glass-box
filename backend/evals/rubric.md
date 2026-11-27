# Usefulness rubric for AI review findings

Used by people labelling the gold set (`evals/label_server.py`) and by the LLM judge (`evals/judge.py`). Each finding
gets three independent yes/no answers. A finding is **useful** only when all three are yes.

The site's business type (restaurant, SaaS, local service, e-commerce, general) comes from the dataset, not the finding.

## 1. Correct

Yes when the finding's claim is true **and** the evidence it cites supports it.

- Read the cited values. If the claim states something the values do not show, or contradicts them, answer no.
- A claim that is true in general but not shown by the cited evidence is no.
- Ignore style. Only truth and support matter here.

## 2. Relevant

Yes when the point matters to this kind of business, for its customers or for how it finds them.

- "No phone link" matters to a restaurant; it matters little to a personal blog.
- Trivia that would not change any decision is no, even if correct.
- A strength (fix "Keep it") is relevant when it is something this business should not lose.

## 3. Actionable

Yes when the fix names a specific change the owner or their developer could make.

- "Add a meta description naming the menu and location" is yes. "Improve SEO" is no.
- For a strength, "Keep it" counts as actionable.
- A fix that needs information the finding does not give (which page, which element) is no.

## Notes for labellers

- Judge the finding as written; do not fix it in your head.
- Use the note field for anything borderline, so the rubric can be tightened later.
