# Usefulness rubric for AI review findings

Used by people labelling the gold set (`evals/label_server.py`) and by the LLM judge (`evals/judge.py`). Each finding
gets three independent yes/no answers. A finding is **useful** only when all three are yes.

The site's business type (restaurant, SaaS, local service, e-commerce, general) comes from the dataset, not the finding.

## 1. Correct

Yes when the finding's claim is true **and** the evidence it cites supports it.

- Read the cited values. If the claim states something the values do not show, or contradicts them, answer no.
- A claim that is true in general but not shown by the cited evidence is no.
- Check the reading, not just the value: when a value has a simpler meaning that undoes the claim, answer no. An
  in-page anchor (`/#section`) is a jump within the page, not a broken link; text cut at a fixed length is how the
  tool stores it, not a page that cuts text off.
- Ignore style. Only truth and support matter here.

## 2. Relevant

Yes when the point matters to this kind of business, for its customers or for how it finds them.

- "No phone link" matters to a restaurant; it matters little to a personal blog.
- Trivia that would not change any decision is no, even if correct.
- A strength (fix "Keep it") is relevant when it is something this business should not lose.
- Be strict. "Could matter to some site" is not enough: answer yes only when the impact the finding claims actually
  follows for this site. Answer no when:
  - the impact is speculative, with nothing in the evidence showing a visitor is affected (a console error on a static
    page that still renders and works);
  - the observation is normal for how pages are measured, not a fault (a phone page is taller in pixels than the same
    page on a laptop; a long homepage is normal for a blog);
  - the evidence shows the choice is deliberate for this kind of site (an app domain whose marketing pages live on
    another domain has a small sitemap by design).
- Whether two findings repeat each other is not part of this question (a separate code check catches duplicates).

## 3. Actionable

Yes when the fix names a specific change the owner or their developer could make.

- "Add a meta description naming the menu and location" is yes. "Improve SEO" is no.
- For a strength, "Keep it" counts as actionable.
- A fix that needs information the finding does not give (which page, which element, which script) is no. "Find the
  failing script in the console and fix it" is a search, not a fix.

## Notes for labellers

- Judge the finding as written; do not fix it in your head.
- Use the note field for anything borderline, so the rubric can be tightened later.
