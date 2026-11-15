# Glass Box — Product Plan to Launch

Companion to `DESIGN.md` (the how and why). This file is the what and when: scope, milestones, acceptance criteria, testing, launch.

Status (2026-11-15): backend steps 0–3 done (job system, safety gate, reachability, real-browser visit, links, technical SEO, Lighthouse speed). Agent loop, report, frontend wiring and deployment not started.

---

## 1. Product

**One line:** paste a business website, get an evidence-backed audit a client can't argue with: what works, what's missing, what to fix first.

**Users**
| User | Wants | Mode they use |
|---|---|---|
| Small-business owner | "Is my site losing me customers?" | Quick |
| Freelancer / agency | A credible audit to win a client | Standard |
| Interviewer (portfolio use) | Proof of real AI-engineering skill | Any, plus the trace view |

**Promise:** every claim has proof (screenshot, HTML, Google/Lighthouse number, DNS record) and a "verify it yourself" link. No made-up statistics.

---

## 2. Launch scope (v1.0)

**In**
- Scan tiers: Quick (1 page), Standard (5), Deep (15). Page, step, time and token caps per tier.
- Site types: Restaurant, SaaS, Local service, E-commerce, General fallback. Shared core checklist plus type add-ons.
- Agent explore loop (DeepSeek V4.1 Flash via Token Harbor; MiMo fallback).
- Checklist → rule-based score with coverage %. Client-facing report: findings as fact (evidence) → impact → fix.
- Static checks: links, technical SEO, speed (Lighthouse; Google field data when a key works), domain intel (SPF/DMARC, RDAP age, SSL expiry, security headers).
- Customer journey test (one goal per site type) with step screenshots.
- Frontend: URL form, mode picker, live progress (SSE), report page at `/report/{job_id}`, screenshots, share link, PDF export.
- Abuse and cost controls: per-IP + cookie limits, Turnstile, global daily token budget.
- Deployment: backend on Hugging Face Spaces (Docker), frontend on Vercel.

**Out (post-launch)**
- Competitor comparison (needs search API).
- Google Business Profile (needs billing).
- Accounts, payments, saved history beyond the browser.
- Generated fixes.

---

## 3. Milestones

Each milestone ends with: tests green, real-site corpus run (section 5), DESIGN.md progress updated, commit.

| # | Milestone | Done when |
|---|---|---|
| M1 | **Real-site test corpus + runner** | `backend/evals/` lists 30+ public sites across all 5 types and failure kinds (dead, redirect loop, bad TLS, JS-only, slow, bot-blocking, huge). `uv run python -m evals.run` scans them, writes a JSON + Markdown summary (outcome, stop reason, timings, words raw/browser, link problems, speed status), and diffs against the last baseline. |
| M2 | **LLM adapter + agent loop (Quick)** | `llm.call()` with retries, fallback model, token accounting from `x-th-free-used-pct`. Tool-calling loop over `open_page`, `record_finding`, `finish` with hard caps. Quick mode produces findings on a real site; every finding references evidence ids. Loop tested offline with a scripted fake model. |
| M3 | **Checklist + scoring** | Core checklist (~25 items) + type add-ons as data files. Rules fill items from facts; agent fills the rest with evidence. Score = earned / possible on checked items; coverage shown. Unit tests per rule. |
| M4 | **Classify → route** | Code signals (schema.org, nav labels, paths, tech fingerprints) + one LLM call; agreement = confidence; conflict → General. Corpus labels give an accuracy number. |
| M5 | **Report + frontend wiring** | Real `POST /api/scans` + SSE progress replaces the scripted terminal; report page with score, coverage, findings, screenshots, verify links; known frontend issues fixed (DESIGN.md §15). Driven end-to-end by a browser harness on every tier. |
| M6 | **Standard + Deep tiers, journey test** | Multi-page exploration within caps; journey test with per-step screenshots. Corpus run on all tiers. |
| M7 | **Domain intel + abuse controls** | SPF/DMARC, RDAP, SSL expiry, headers; rate limits, Turnstile, daily budget. |
| M8 | **Deploy + launch** | Docker image (Python, Playwright Chromium, Node + Lighthouse) on HF Spaces; Vercel frontend; smoke test against production; launch checklist (section 7) complete. |

Parallel tracks: M1, M5's frontend shell, and M8's Dockerfile can start now. M2 → M3 → M4 → M6 are sequential.

---

## 4. Architecture at launch

```
Browser (Vercel, Next.js) ──POST /api/scans──▶ FastAPI (HF Spaces)
        ◀──SSE progress / JSON report──         │
                                                 ├─ JobRunner (2 concurrent, 20 waiting, per-tier time limit)
                                                 ├─ Safety gate (every request, every hop, DNS pinning)
                                                 ├─ BrowserSession (Chromium, Pixel 7, all traffic via GateProxy)
                                                 ├─ Static checks: links · SEO · Lighthouse · domain intel
                                                 ├─ Agent loop (llm.call → tools → findings, hard caps)
                                                 └─ Checklist rules → score → report
```

---

## 5. Testing strategy

| Layer | What | Tool |
|---|---|---|
| Unit | Gate, fetch, proxy, facts, rules, scoring, LLM adapter (fake model) | pytest |
| Local integration | Real Chromium against local sites reached as public names; SSRF canary + control + sabotage checks | pytest |
| **Real-site corpus** | 30+ sites × each tier; results diffed against a baseline so regressions show | `evals/run.py`, `jk:control-cli` harness |
| UI | Every tier from the frontend: submit, live progress, report, screenshots, error states, mobile width | `jk:control-ui` browser harness |
| API/CLI | Start server, scan, stream SSE, fetch files, shut down cleanly; no leftover processes | `jk:control-cli` harness |

**Corpus coverage (by type × condition):**
- Types: restaurant, SaaS, local service, e-commerce, portfolio/blog (general), non-English, JS-only SPA, heavy media.
- Conditions: healthy, redirect chain, 404 homepage, expired/self-signed TLS (badssl), bot-blocking (403), very slow, huge page, no robots/sitemap, noindex.
- Each entry: URL, expected type, expected outcome (`incomplete`/`stopped:<reason>`), notes. Public, stable sites only; no hammering (one scan per site per run).

---

## 6. Quality bars

- Every report claim links to evidence; a reviewer spot-check of 10 findings per release finds 0 unsupported claims.
- Same site scanned twice: score within ±5, same top-3 findings.
- Quick scan p90 under 180 s; Standard under 6 min; Deep under 12 min.
- Token cost per tier measured and within the weekly free allowance at expected volume.
- No SSRF regression: canary tests always in CI.

---

## 7. Launch checklist

- [ ] Corpus green on all tiers; baseline committed.
- [ ] UI harness passes on desktop and phone width.
- [ ] Production smoke scan from the deployed frontend.
- [ ] Secrets only in host secret stores; none in the image or repo.
- [ ] Rate limits + daily budget on; budget exhaustion shows a friendly message.
- [ ] Privacy note (what we store, for how long).
- [ ] README with demo GIF, architecture diagram, and "how evidence works".
- [ ] Chromium sandbox decision recorded (DESIGN.md §14).

---

## 8. Risks

| Risk | Severity | Mitigation |
|---|---|---|
| Free LLM allowance runs out (~3M tokens/week) | High | Tier token caps, compact context, global budget, cache 24h |
| Browser exploit from a malicious site (sandbox off) | High | Keep Chromium current, no secrets in browser env, consider separate container |
| HF Spaces free tier limits (CPU, sleep, RAM) | Medium | Measure early in M8; 1–2 concurrent scans |
| Sites blocking bots | Medium | Report as "blocked", never as broken |
| No real-visitor speed data (Google key needs billing) | Medium | Lighthouse lab data, clearly labeled; verify link |
| Score instability | Medium | Rules over LLM judgment; stability check in corpus |

---

## 9. After launch

Competitor comparison → Google Business Profile → saved accounts → generated fixes per finding → evals dashboard.
