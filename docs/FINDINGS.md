# Findings log: observability, evals and what they found

A record of what was found while adding tracing and evals to Glass Box, how each problem was detected, how it was fixed, and
what is still open. Every number here comes from a run on this project; where a number rests on a small sample, it says so.

Started 2026-11-19. Phoenix is Arize's open-source LLM observability tool, run locally at `/phoenix` on the site.

## Vocabulary

- **Trace**: one end-to-end run (here, one scan). **Span**: one step inside it, with start, end, attributes and a parent.
- **Observability** answers "what happened in this run". **Evals** answer "was the output good", with a score.
- **Dataset / task / evaluator / experiment**: a fixed list of inputs; the function run on one input; a check that scores
  one output; and the saved run of task plus evaluators over every input, so two versions can be compared.
- **Reference-free evaluator** judges an output on its own. **Reference-based** compares with a stored answer.

## What was built

| Piece | Where | Commit |
|---|---|---|
| Tracing: one trace per scan, stage spans, `llm call` spans with model/tokens/fallback, `record_finding` tool spans | `backend/app/tracing.py`, `llm.py`, `agent.py`, `pipeline.py` | `ce81ec6` |
| Code evals for findings, and a script that posts the scores to a trace | `backend/evals/finding_checks.py`, `score_scan.py` | `ce81ec6` |
| Phoenix viewer served on the site under `/phoenix` | `next.config.ts` | `39c4c77` |
| Experiment over 8 fixed sites with 4 evaluators | `backend/evals/experiment.py` | `c3e3c2d`, `9cb780c`, `05a3ed6` |
| Findings may cite several evidence paths | `backend/app/agent.py`, `evals/finding_checks.py` | `a37c6a8` |

Tracing is off unless `PHOENIX_COLLECTOR_ENDPOINT` is set and the optional `observability` dependency group is installed, so
the scan code is the same either way.

## Findings

Each entry: what was found, how it was detected, the cause, the fix, the evidence, and the status.

### 1. Tracing picked up noise and hung the scan under the HTTP request

- **Detected:** the first traced scan showed FastAPI's own request spans in the project, and the scan trace nested under
  the `POST` that started it.
- **Cause:** FastAPI creates spans through the global OpenTelemetry provider, and asyncio tasks copy the caller's context,
  so the scan joined the request's trace.
- **Fix:** a private tracer provider (`set_global_tracer_provider=False`) and a `root=True` option that starts the scan as its
  own trace.
- **Evidence:** a real scan produced 19 spans, all scan-related, with the root span having no parent.
- **Status:** fixed.

### 2. The record-time gate taught the model to dodge it

- **Detected:** reading the gate's rejection message while writing the evals. `check_finding` rejects a number that is not in
  the cited evidence, and the message said "Write it in words".
- **Cause:** the instruction itself. A spelled-out number ("seven slow images") cannot be checked against evidence, so the
  gate's own advice defeated its purpose.
- **Detection method added:** `numbers_in_digits` code eval.
- **Measured (baseline, 7 sites x 3 runs):** mean 0.87, and a single site's score moved by up to 0.60 between identical runs.
- **Fix:** the gate now rejects any spelled-out number (`5a2bd7e`), and the message tells the model to cite evidence that
  contains the number or leave it out. The spelled-number pattern is defined once in `app/agent.py` and imported by the eval,
  so the gate and the eval cannot disagree.
- **Evidence:** `numbers_in_digits` is 1.00 on all 20 runs after the change. A test fails when the gate is disabled. Findings
  per scan (6.6 to 6.1), tokens and time moved by less than the run-to-run spread, so no cost was measurable. 20 runs is a
  small sample, so this does not prove there is no cost.
- **Status:** fixed.

### 3. The render health gate wrongly stopped a healthy site (paulgraham.com)

- **Detected:** the first experiment run. paul-graham was the only site with `outcome_as_expected = 0`, stopped as
  `render_failed`.
- **Reproduced:** rescanning through the backend stopped the same way, so it is deterministic, not a hosting hiccup.
- **Cause:** two different measures were being compared. The scanner sends a phone user agent, and the site (`vary:
  User-Agent`) returns a mobile page whose hamburger menu holds about 1,260 words of links. The raw-HTML counter included them
  (1,299 words); the browser's visible text did not (35 words). A third-party script also logged a console error, and the gate
  treated any console error plus "collapsed text" as a failed render.
- **Fix (`28b3eeb`):** the browser now also counts all words in the page's text nodes, hidden menus included and skipping
  the same elements the HTML counter skips, and the gate compares that with the raw-HTML count. The threshold was not
  loosened, because that would have hidden the bug.
- **Evidence:** a regression test built from the real case fails without the fix and passes with it. All 172 tests passed.
  A real scan of the site now finishes with findings, and the 3x runs scored `outcome_as_expected` 1.0 on paul-graham.
- **Status:** fixed. Not fixed: any console error, even from a third-party script, still counts as "scripts failed".

### 4. An experiment with several evaluators silently ran fewer than expected

- **Detected:** the first dry run reported 2 evaluator runs where 4 were expected.
- **Cause:** Phoenix names an evaluator from its function's qualified name. The three finding-check wrappers shared one, so
  they collapsed into one name.
- **Fix:** `create_evaluator(name=...)` sets the name explicitly (`evals/experiment.py`).
- **Evidence:** the next run reported 4 evaluator runs and 32 evaluations for 8 task runs.
- **Status:** fixed.

### 5. One run per site cannot show whether a change helped

- **Detected:** two runs of the same code and prompt (same prompt hash) scored differently per site, in both directions.
- **Cause:** model output varies between runs.
- **Method:** `--repetitions N` runs each site N times. Baseline used 3. The noise floor for `numbers_in_digits` was a swing of
  0 to 0.60 per site (5 of 7 sites varied), so a change counts only if it moves the average by more than that.
- **Status:** method in place. 3 runs per site is still a small sample.

### 6. About half the model's tool budget is spent on rejected findings

- **Detected:** reading `agent.rejected_calls` and `stop_reason` from the experiment output.
- **Measured:** about 5 of 12 tool calls rejected per quick scan, before and after the digit gate (5.2 and 5.5). 19 of 21
  baseline scans, and 16 of 20 scans after the digit gate, ended at the step limit instead of finishing.
- **Reasons, 230 calls across the 24 scans of `gate-digits-x3`:** 53% accepted. Rejected: 33% digit numbers that are not in the
  one cited value, 4% evidence too broad, 4% path does not exist (6 of those 10 had a wrong `checks.` prefix), 3% numbers
  written as words, 3% malformed JSON.
- **Cause of the largest group:** the numbers are real, not invented. The model cites one path but writes a claim that combines
  several facts ("29 images and 40 links", "31,477 px on a phone versus 28,622 px on desktop", a score with LCP and CLS). The
  gate only checks numbers against the one cited value.
- **Mistake in the first analysis:** a sample of 36 calls from 3 scans put the `checks.` prefix at 4 of 18 rejections, so I
  planned to fix it first. With 230 calls it is 6 (3% of calls). Small samples can mislead the order of work.
- **Fixed so far:** the `checks.` prefix is accepted, and a wrong path now gets a message listing where valid paths start
  (`3ce159e`). A run of 8 scans after the change (`fixes-check`) did not show a visible drop in rejections (6.3 per scan on one
  run per site), which fits a 3% cause.
- **Fix (`a37c6a8`):** `record_finding` takes an optional `also_cites` list of up to 3 more evidence paths. Numbers in the claim
  may come from the primary path or any extra, every extra must exist and not be too broad, and the eval re-checks the extras.
  It is additive: a finding without it has the same shape, so the UI is unchanged.
- **Result (`also-cites-x3`, 21 scans against `gate-digits-x3`'s 20):**

  | | before | after |
  |---|---|---|
  | Calls accepted | 53% | 63% |
  | Rejected for a digit number not in the cited values | 33% | 17% |
  | Rejected per scan | 5.5 | 4.3 |
  | Findings per scan | 6.0 | 7.4 |
  | Tokens per scan | 16.0k | 21.7k |
  | Scans that ended by finishing, not at the step limit | 4 of 20 | 4 of 21 |

  The budget problem is smaller but not gone: the model still uses the whole 12 calls, now with more accepted findings, and
  costs about a third more tokens than the step before (16.0k to 21.7k per scan). Number-written-as-words rejections rose from 3% to 8% and malformed JSON from 3% to 5%.
  I have not found why. The extra array argument may make the JSON harder to write.
- **Honesty check:** 142 of 155 findings (92%) now use `also_cites`. Of 280 extra paths, 78 (27%) supply a number the claim
  uses and the primary path lacks. The rest mostly look like supporting evidence for claims without numbers (for example
  "no phone link" backed by `home.contact.phone_links`). The gate cannot tell relevant from loosely related paths. I read 8
  examples and all related to their claim; the rest are UNVERIFIED.
- **What the remaining rejections are (`also-cites-x3`, 246 calls):**
  - 12 malformed-JSON calls (5%) are cut off, not badly written. All 11 affected scans had a reply of exactly 4,000 output
    tokens, which is the cap, and 13 of 61 replies (21%) hit it. The model batches many long findings in one turn and the
    last is lost.
  - 43 digit rejections (17%): 35 of them miss one number, usually one the model counted itself ("1 of 3 buttons") or an
    advice target ("150 characters"). The gate is right to reject; the retry is the cost.
- **Second fix (`5b38f3b`):** the output cap goes from 4,000 to 8,000 tokens, the truncation message says to record at most 4
  per turn, and the prompt asks for up to 4 findings per turn, digits only, and no self-counted or target numbers.
- **Result of the second fix (`reply-cap-x3`, 24 scans on a fresh key, against `also-cites-x3`):**

  | | before | after |
  |---|---|---|
  | Calls accepted | 63% | 79% |
  | Digit numbers not in the cited values | 17% | 4% |
  | Malformed JSON (cut off) | 5% | 0.4% (1 call) |
  | Rejected per scan | 4.3 | 2.4 |
  | Findings per scan | 7.4 | 9.2 |
  | Tokens per scan | 21.7k | 29.5k |
  | Seconds per scan | 54.5 | 61.0 |
  | Ended by finishing, not the step limit | 4 of 21 | 5 of 21 |

  17 of 79 model replies were longer than 4,000 tokens, so the old cap was cutting about one reply in five. The three changes
  went in together (cap, truncation message, prompt number rules), so I cannot say how much of the drop in digit rejections
  is the prompt and how much is the cap. The cost is about a third more tokens than the step before (21.7k to 29.5k per scan).
  Taken together, from `gate-digits-x3` to `reply-cap-x3`, tokens per scan rose 84% (16.0k to 29.5k), and tokens per accepted
  finding rose about 20% (2.7k to 3.2k, from 6.0 and 9.2 findings per scan). Quote these cumulative figures, not "a third".
- **What "accepted" means:** a finding passes the gate when it cites real evidence and its numbers match that evidence. It does
  not mean the finding is correct or useful, so more accepted findings per scan (6.0 to 9.2) may include more noise. The
  samples are 24 scans on 8 sites, and the last run used a different API key from the earlier ones.
- **Left over:** 6% of calls name a path that does not exist and 5% cite evidence that is too broad. Most scans still end at the
  step limit, now with more accepted findings in the same 12 calls.
- **Status:** fixed and measured.

### 7. A scan with no AI review still counted as a success

- **Detected:** `reply-cap-x1` scored `outcome_as_expected` 1.00 although 5 of 7 scans got no answer from the model.
- **Cause:** a scan whose AI review fails still ends as `incomplete`, and the eval compared only that outcome with the
  expected one.
- **Fix:** the `ai_review_ran` evaluator (`evals/experiment.py`) scores 0 when the review's stop reason is
  `model_unavailable`, and `n/a` when the scan stopped before the review.
- **Evidence:** run on the saved outputs of `reply-cap-x1`, it gave 0 for exactly those 5 scans and 1 for the 2 that finished.
- **Also seen:** the product itself degraded honestly. The scan reported "No AI model answered after retries" and did not
  invent findings.
- **Status:** fixed in the eval; not committed to a baseline yet.

### 8. The free model allowance ran out in the middle of an experiment

- **Detected:** `reply-cap-x1`: 5 of 7 scans ended `model_unavailable` with HTTP 429, and the allowance reported 99 to 100% used.
- **Cause:** one API key, whose free allowance is shared across all calls, and 24-run experiments use about 14 points each.
- **Fix (`d9aba0d`):** `app/llm.py` reads `TOKEN_HARBOR_API_KEY`, `TOKEN_HARBOR_API_KEY_2` and so on. A 429 moves the call to the next
  key at once (no wait), and later calls start from the key that worked. When every key has answered 429 it waits and retries as
  before, then falls back to the second model. A single key behaves exactly as it did. The trace records which slot answered
  (`llm.key_slot`), never the key, and error messages never hold a key.
- **Evidence:** 4 new tests (switch without waiting and sticky key, wait-and-retry when all keys are limited, no key in the error,
  blank and repeated keys ignored); disabling the switch fails 3 of them. All 182 tests pass.
- **Status:** fixed and verified: one call through the adapter was answered by the second key, which has its own allowance, and all 79 model calls of `reply-cap-x3` used it with no fallback model.

### 9. A usefulness judge: built, calibrated on dev, not yet trusted on held-out data

The code checks above measure form, not usefulness. This entry adds an LLM judge for usefulness and checks the judge before
trusting it.

- **Rubric (`evals/rubric.md`):** three yes/no questions per finding. Correct (true and supported by the cited evidence),
  relevant (matters to this kind of business), actionable (a specific, doable fix). Useful = all three.
- **Gold set (`evals/gold.py`, `gold_set.json`):** 63 real findings sampled from `reply-cap-x3` (194 findings), 9 per site over 7
  sites, near-duplicate titles dropped, seed 7. Each cited value is shown with the record it sits in (`links.3.above_fold` shows
  which link), since a bare `false` cannot be checked.
- **Reference labels: from a stronger model, not people.** All 63 were labelled by Claude Opus 5.5 at the user's choice
  (`reference_labels_claude.json`, kept separate from the human file). A person labelled 3 (`gold_labels.json`); on those 3 the
  two agree 9/9, all yes, which is weak evidence. Every number below is agreement with Claude's labels, not with people.
- **Judge (`evals/judge.py`):** Mistral Large 4 on NVIDIA NIM, temperature 0, JSON schema output, one reason per question. A
  different model family from the agent (DeepSeek), its own prompt written from the rubric, and no import from `app/` (a test
  enforces this), so it does not reuse the agent's prompt or gate.
- **Split:** the first random split left test with 3 "not useful" of 35 and no "not actionable". Kappa is unstable with so few
  negatives, so the 63 were re-split by reference label pattern (`--stratify`): dev 31 / test 32, 7 "not useful" in each.
  Criteria with fewer than 5 negatives (correct, actionable) are reported by raw agreement and counts, not kappa.
- **Problems found while building it:** the model always reasons first and spent a 700-token budget on reasoning alone,
  returning nothing ("none" effort is rejected, the thinking switch is ignored): fixed with an explicit effort and an 8,000
  budget. A 180 s timeout cut off calls that took up to 504 s, and dropped connections were not retried: fixed, and one failed
  finding is now skipped and counted instead of aborting the run.

**Results** (medium reasoning effort; kappa with bootstrap 95% interval; n = findings):

| Split | Rubric | Correct agree | Relevant kappa | Actionable agree | Useful agree | Useful kappa |
|---|---|---|---|---|---|---|
| dev, n=31 | v1 | 0.94 | 0.00 [0.00, 0.00] | 0.97 | 0.81 | 0.31 [-0.08, 0.71] |
| dev, n=31 | v2 (tuned on dev) | 0.87 | 0.89 [0.60, 1.00] | 1.00 | 0.94 | 0.82 [0.51, 1.00] |
| **test, n=32** | **v2, run once** | **0.91** | **0.35 [-0.11, 0.78]** | **0.97** | **0.84** | **0.57 [0.17, 0.89]** |

- **v1 → v2:** with v1 the judge called every dev finding relevant. Rubric v2 says what "not relevant" looks like
  (speculative impact, measurement artifacts such as a phone page being taller in pixels, by-design choices), that a simpler
  reading of a value can undo a claim (an in-page anchor is not a broken link), and that "find the script" is not a fix.
- **Held-out result:** useful kappa 0.57 is below the 0.6 bar set before the run, and the drop from 0.82 on dev shows the v2
  rules partly fit the dev cases. With 7 negatives per split the intervals are wide; the test number is the honest one.
- **The reference is noisy too.** In about 4 of the 9 test disagreements the judge looks right: joes-pizza-07 claims "no
  location details" while the cited text includes the address, and two findings whose reference note says the claim is not
  cited are still labelled correct. Re-labelling them now would be tuning on test, so they stand; it means agreement with this
  reference understates the judge as much as it may overstate it.
- **Cost:** median 142 s and about 3,600 tokens per finding on test (free NIM tier, shared key; runs were scheduled so they
  did not overlap another project's).
- **Status:** judge built and calibrated; **not trusted** for scoring the agent (useful kappa 0.57 < 0.6 on held-out data). The
  planned baseline usefulness and before/after agent change are not done, since a score from an untrusted judge would not mean
  much. Next: more labelled findings with more negatives (ideally some labelled by a person), then a fresh held-out test.

## Experiments

All ran on dataset `glass-box-sites` (8 sites, quick tier, model `deepseek-v4.1-flash:free`, prompt hash `b3481a4c`).

| Name | Runs | What changed | Result |
|---|---|---|---|
| `baseline` | 8 | nothing | paul-graham stopped (`render_failed`) |
| `render-gate-fix` | 8 | render gate fix | `outcome_as_expected` 8/8 |
| `baseline-x3` | 24 | 3 runs per site | `numbers_in_digits` mean 0.87, swings up to 0.60 |
| `gate-digits-x3` | 24 | gate rejects spelled numbers | `numbers_in_digits` 1.00 |
| `fixes-check` | 8 | `checks.` prefix accepted; scans join their run's trace | all four evaluators 1.00; 6.3 rejected calls per scan |
| `also-cites-x3` | 24 | findings may cite up to 3 more paths (and the prompt explains it) | 4.3 rejected per scan, 7.4 findings, `outcome_as_expected` 1.00 |
| `reply-cap-x1` | 8 | output cap 8,000, prompt number rules | invalid: free allowance exhausted, 5 of 7 scans without a review |
| `reply-cap-x3` | 24 | same changes, fresh API key | 2.4 rejected per scan, 9.2 findings, 5 evaluators all 1.00 except duplicates 0.99 |

## Open issues

- **Experiment spans are filed in a hidden project.** Phoenix rewrites the project of spans created inside an experiment run, so
  scans from experiments are in a project named `Experiment-...`, not `glass-box`. They were first unlinked from the run
  because the scan started its own trace; fixed in `05a3ed6`, verified: one run's trace holds 24 spans with the scan tree.
  (An earlier version of this log said these scans were not traced. That was wrong.)
- **Free-model allowance:** the scan output reported 71% used (resets 2026-11-24), at roughly 14 points per 24-run experiment.
  Not verified what this counts exactly.
- **Network flakes:** 2 of 24 runs in `gate-digits-x3` stopped as `unreachable` (joes-pizza once, tls-expired once, which
  should be `tls_error`). Looked like network blips; not confirmed.
- **Naming:** a finished scan's outcome is `"incomplete"`, a leftover from the first commit (`fb59294`, "Later scan steps not
  built yet"). It is used by the UI, the corpus file, the baseline and tests, so a rename is one coordinated change.
- **Eval limits:** the three finding checks only measure whether output is well formed (real evidence, no duplicates, digits).
  They can all pass while the findings are useless. A rubric and an LLM judge for usefulness now exist (finding 9), but
  the judge is not yet trusted on held-out data.
  `numbers_in_digits` is also circular by design: it imports the same pattern (`NUMBER_WORDS`) the gate now enforces, so
  1.00 after the gate change shows the gate works, not that the model got better.
- **Step limit:** in `reply-cap-x3`, 16 of 21 scans still ended at the 12-call limit instead of finishing.
- **Old traces:** about 90 early traces from the first run (with the noisy FastAPI spans) remain in the `glass-box` project.
- **Corpus runner** (`evals/run.py`, 64 sites) is not traced or scored by these evals yet.

## How to reproduce

```bash
# Phoenix (separate process; data kept in ~/.phoenix-glassbox)
cd ~/.phoenix-glassbox && PHOENIX_WORKING_DIR=$PWD PHOENIX_HOST_ROOT_PATH=/phoenix uvx --from arize-phoenix==21.0.0 phoenix serve

# backend with tracing on
# FRONTEND_ORIGIN must be the address of the page that calls the API, or the browser's preflight is refused and the
# page says "Can't reach the Glass Box server"
cd backend && FRONTEND_ORIGIN=http://localhost:3132 PHOENIX_COLLECTOR_ENDPOINT=http://localhost:6006 \
  uv run --group observability uvicorn app.main:app --port 8832

# score one finished scan
uv run python -m evals.score_scan SCAN_ID

# experiment: one site without saving, or the full set 3 times
PHOENIX_COLLECTOR_ENDPOINT=http://localhost:6006 uv run --group observability python -m evals.experiment --dry-run 1
PHOENIX_COLLECTOR_ENDPOINT=http://localhost:6006 uv run --group observability python -m evals.experiment --name NAME --repetitions 3
```

## How to tell it in an interview

- **Setup:** "I added tracing to an LLM audit agent with OpenTelemetry and Arize Phoenix, so each scan is one trace: stages,
  every model call with tokens and fallback, and every tool call with why it was rejected."
- **The loop:** "I turned a failure into a test and a dataset example, then measured the fix. I did not just change the
  prompt and look once."
- **False positive:** "My own safety check stopped a healthy site. The cause was that I compared two different word counts, so
  I made both sides count the same thing instead of loosening a threshold, and added a regression test."
- **Variance:** "The same prompt scored 1.0 and 0.5 on the same site, so I repeat runs and only call a change an improvement
  if it moves the average by more than the noise."
- **Gate design:** "My validator's error message told the model to spell numbers out, which defeated the validator. Error
  messages are prompts. I enforced digits in code, so it needs no repeated runs to verify."
- **Sample size:** "My first breakdown, from 36 calls, ranked a 3% problem first. With 230 calls the real cause was clear. I now say how big the sample is before I act on it."
- **Hidden cost:** "Quality scores did not show that half the tool budget went to rejected calls. I track rejections and steps
  next to quality."
- **Limits:** "My code checks only measure well-formedness, and most scans still end at the step limit. My digit score is
  1.00 because the gate and the eval share one pattern, so it proves the gate works, not that the model improved."
- **Judging the judge:** "I built an LLM judge for usefulness, then checked it against reference labels before using it. It
  scored kappa 0.82 on the split I tuned the rubric on and 0.57 on the held-out split, below the 0.6 bar I set beforehand, so I
  did not use it to score the agent. The references came from a stronger model with only 3 human spot checks, and some of
  them look wrong; the next step is more labels, some by a person, and a fresh test set."

## Resume lines (each is backed by an entry above)

- Added OpenTelemetry / Arize Phoenix tracing to an LLM website-audit agent: one trace per scan, with spans for each stage,
  model call and tool call.
- Built a code-based eval suite and a Phoenix experiment harness over a fixed 8-site dataset, with repeated runs to separate
  real changes from model variance.
- Found and fixed a false-positive in a render safety gate (a healthy site was refused) by making both sides of its
  comparison measure the same thing, with a regression test.
- Found that a validator's error message taught the model to dodge it, and replaced that prompt-dependent behaviour with a
  deterministic code check, with a test that fails when the check is disabled. (The eval score of 0.87 to 1.00 reflects the
  gate working; it is not a measure of model quality.)
- Reduced rejected tool calls per scan from 5.5 to 2.4 (accepted calls 53% to 79%) by letting findings cite several evidence
  paths and raising a reply cap that was cutting off one reply in five. Cost: tokens per scan +84%, per accepted finding
  about +20%. Measured on 24 scans over 8 sites; "accepted" means well-formed and evidence-backed, not verified correct.
- Built an LLM-judge usefulness eval (rubric, 63-finding gold set, a judge from a different model family) and validated it
  against reference labels from a stronger model (Claude), spot-checked by a person on 3 findings: kappa 0.82 on the tuning
  split, 0.57 on the held-out split, below the preset 0.6 bar, so it is documented as not yet trusted.
