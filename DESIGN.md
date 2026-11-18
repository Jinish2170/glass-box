# Glass Box — Design & Plan

Website audit agent. Give it a business URL; it explores the site like a customer, collects evidence, and produces a client-facing report: what the site has, what it lacks, and what to fix — with proof for every claim.

Built as an AI-engineer portfolio project. Goal: build it step by step and understand every decision.

Status: building. Done: background job system with live progress, URL safety gate (step 0), reachability check (step 1), real-browser page visit with screenshots (`open_page`), static checks (links, technical SEO, speed via Lighthouse). Next: first agent loop (step 4).

---

## 1. Core principles

1. **Evidence or it doesn't ship.** Every claim in the report carries proof that a client cannot dispute.
2. **Agent decides what to do, not what's true.** The agent chooses pages and tools; facts come from tools, scores come from rules.
3. **Code enforces, prompts guide.** Safety and limits live in code. Prompts use positive framing (no "don't do X" lines).
4. **Simple first, measure, then improve.** Start with simple rules, log the cases where they fail, use those logs as test data.
5. **Build for failure now, build for scale later.**

---

## 2. Evidence standard

| Level | Example | In report? |
|---|---|---|
| **Observed** | Screenshot, HTML snippet | Yes |
| **Measured by trusted source** | Google PageSpeed/CrUX, DNS lookup, RDAP, Wayback | Yes — strongest, include "verify yourself" link |
| **Estimated** (third party) | "~2k visits/month" | Only clearly labeled, or excluded |
| **Invented** | "You lose 70% of visitors" | Never |

Every claim stores: `source`, `raw_value`, `checked_at`, `verify_link_or_command`.

Real Google traffic numbers are **not** provable from a URL (they need the owner's Search Console / Analytics). We report provable proxies instead (analytics installed or not, CrUX data present or not).

---

## 3. Scan modes (user chooses)

| Mode | Page cap | Purpose |
|---|---|---|
| Quick | 1 (homepage) | First impression |
| Standard | 5 | Main pages |
| Deep | 15 | Full audit |

Numbers are starting guesses; tune after real scans. Each mode also caps **steps (tool calls)** and **time**.

- **Hard stop:** budget reached — never exceeded.
- **Soft stop:** agent calls `finish()` when the checklist is answered — may stop early.

---

## 4. Scan flow

| # | Step | Run by |
|---|---|---|
| 0 | URL safety: block internal/private addresses (SSRF) | Code |
| 1 | Reachability gatekeeper: redirects, 404, parked domain, login wall, CAPTCHA, "under construction" → stop with clear message | Code + one AI check |
| 2 | Static checks start in parallel (speed, links, technical SEO, domain intel) | Code |
| 3 | Classify industry → load profile | Code signals + AI |
| 4 | **Explore loop** (the only true agent part) | Agent |
| 5 | Fill checklist → compute score | Code (rules) |
| 6 | Analysis + client-facing report | AI |
| 7 | Finish: save, show | Code |

Explore loop, each round: open page (facts + screenshot) → record findings with evidence → check budget → next page or `finish()`.

---

## 5. Industry classification (classify → route)

**Signals (cheap code first, then AI):**
- Structured data (`schema.org` `@type`, e.g. `Restaurant`)
- Navigation labels ("Menu", "Pricing", "Cart")
- URL paths / sitemap (`/menu`, `/products/`)
- Tech fingerprints (Shopify, OpenTable, Calendly)
- Title + meta description
- Page text (AI reads)
- Screenshot (only if model supports vision)

**Agreement = confidence.** Signals agree → use industry profile. Signals conflict or low confidence → **general profile** (v1 rule). Report shows "Detected: X (confidence, because …)"; user can override.

Conflicting cases are logged (URL, signals, choice) → future eval set. Later upgrade: primary + secondary industry for hybrid businesses.

**Profiles = shared core + industry add-ons:**

| Industry | Extra must-haves | Key pages |
|---|---|---|
| Restaurant | Menu, hours, reservation/order, map | Menu, Book, Location |
| SaaS | Pricing tiers, free trial, demo, integrations | Pricing, Features, Docs |
| Local service | Service area, tap-to-call, booking, reviews | Services, Contact |
| E-commerce | Product photos, prices, shipping & returns, cart | Product, Shipping, Returns |
| General (fallback) | Core only | Home, About, Contact |

---

## 6. Checklist & scoring

Core areas (weights are draft):

| Area | Visitor's question | Weight |
|---|---|---|
| Clarity | What do you do, for whom? (within 5s) | 20 |
| Conversion | How do I buy / contact you? | 25 |
| Trust | Can I trust you? | 20 |
| Offer | What do I get, at what price? | 15 |
| Experience | Is it easy to use? (mobile, speed, broken links) | 10 |
| Findability | Can people find you on Google? | 10 |

Checklist item shape:

```json
{
  "id": "conversion.tap_to_call",
  "area": "Conversion",
  "question": "Is there a phone link visitors can tap on mobile?",
  "status": "fail",
  "evidence": "No tel: link found on Home, Contact",
  "pages_checked": ["/", "/contact"]
}
```

| Status | Whose problem | Counts in score |
|---|---|---|
| pass | — | full points |
| partial | site's (present but weak) | half points |
| fail | site's (missing) | 0 |
| not_checked | ours (budget ran out) | excluded |
| unsure | ours (tool couldn't tell) | excluded → improve that tool |

`score = points earned ÷ points possible on checked items`. Always show **coverage** next to the score ("72, based on 80% of checklist"). Open question: minimum coverage before a score is shown.

Report finding format: **fact (evidence) → business impact → fix**.

---

## 7. Tools

**Agent tools** (the agent chooses when to call):

| Tool | Purpose |
|---|---|
| `open_page(url)` | Load page (auto-scrolls), return structured facts: title, meta, headings, nav links, buttons, forms, text |
| `screenshot(full_page)` | Visual evidence (needs vision-capable model for AI to read it; always saved for report) |
| `click(target)` | Restricted: open menus, popups, tabs, dismiss cookie banners only |
| `record_finding(area, evidence, impact, fix)` | Save a finding with proof |
| `finish()` | Soft stop |

**Static checks** (run on every scan as plain code, results passed to AI): speed, broken links, technical SEO, domain intel (section 8).

Tool rules:
- Design tools around facts needed, not human actions.
- Keep the tool set small — every tool description costs tokens and adds wrong-choice risk.
- A tool is a permission: `click` is enforced in code — never submits forms, never types into fields, never leaves the site.
- Page content is wrapped as `<page_content url="…">…</page_content>` and framed as evidence to analyze. Hidden text aimed at AI becomes a finding.

---

## 8. Domain intelligence (static, provable)

| Area | What we get | Proof | Example talking point |
|---|---|---|---|
| Email setup | SPF / DMARC records | DNS lookup | "Emails from your domain may land in spam" |
| Tracking | Analytics / Meta Pixel installed | Tag in page code | "You can't measure your traffic — no analytics installed" |
| Real users | CrUX field data (via PageSpeed Insights) | Google report link | No CrUX data = Google doesn't see enough visitors |
| Speed | Lab score + Core Web Vitals | PageSpeed link | "Mobile loads in 6.2s" |
| Technical SEO | Title, meta, H1, sitemap, robots.txt, noindex, structured data, alt text | Code snippets | "Services page hidden from Google (noindex)" |
| AI crawler access | robots.txt rules for AI crawlers | robots.txt | "You block AI assistants from reading your site" |
| Search presence | Brand + city search results | Saved results | "Competitor X appears for 'dentist Ahmedabad'; you don't" |
| Google Business Profile | Rating, reviews, hours, address/phone match | Places API data | "Maps says you close at 6, website says 8" |
| History | Domain age, first archive, last redesign | RDAP + Wayback links | "Site unchanged since 2019" |
| Security | SSL expiry, security headers | Certificate data | "SSL expires in 9 days" |

Cost notes (UNVERIFIED against official docs):
- PageSpeed Insights API: free with a free API key.
- Wayback CDX API: free, no key, may rate-limit.
- Google Places API: free monthly allowance per SKU, needs billing account.
- Search API: Brave free tier removed (Feb 2026); Serper / Tavily have small free tiers.

---

## 9. Differentiators

1. **Customer journey test** — agent plays a real customer with a goal and reports friction.
   - Goal = **who** + **wants** + **success means**.
   - Proof: screenshot + action + time for every step, plus a video replay (Playwright recording).
   - Restaurant examples:
     - Mobile visitor wants to book a table for Saturday → success = reached booking form/link.
     - New visitor wants menu and prices → success = found menu items with prices, without a PDF download.
2. **Real competitor comparison** — find 2–3 real competitors (same industry + city), scan them, compare with evidence. Replaces the made-up "industry benchmark" in the current UI.

Parked:
- Generated fixes → later, as an on-demand "Generate fix" button per finding.
- AI visibility ("what ChatGPT thinks of you") → not provable; only verifiable parts (AI crawler rules, structured data) go into the checklist.
- Consistency/freshness checks across pages (price mismatches, stale dates) → candidate for later.

---

## 10. Reliability (decide now)

- **Scan = background job.** `POST /scan` returns a `job_id` immediately; frontend gets live progress (SSE or polling); result saved under the job. Report URL: `/report/{job_id}` — refresh-safe.
- **Timeouts on every** browser action and external call.
- **Retry only transient errors** (timeout, 429, 5xx) with exponential backoff + jitter. Permanent errors (404, bad input, bad key) fail fast.
- **Partial results are OK.** A failed tool marks its items `unsure`; the scan continues.
- **One LLM adapter** (`llm.call()`) so the model can be swapped or fall back to a second model.

Later: concurrency (start with 1–2 browsers + queue), 24h result caching, resume-after-crash, multi-server scaling.

---

## 11. Abuse & cost control

Layers, cheapest first:
1. Rate limit per IP + anonymous cookie (e.g. N free Quick scans/day — number TBD).
2. Bot check (Cloudflare Turnstile, free).
3. Verified email required for Standard / Deep.
4. **Global daily budget** — hard ceiling on total cost whatever anyone does.

Recent scans remembered in the browser's local storage. No invasive device fingerprinting in v1 (privacy law: GDPR / India DPDP; unreliable; false matches). Revisit only if abuse is real, with a privacy notice.

---

## 12. Stack & hosting

| Part | Choice | Status |
|---|---|---|
| Frontend | Next.js 16 (existing) → Vercel free tier | Exists |
| Backend | Python FastAPI + Playwright (Chromium headless shell), Docker → Hugging Face Spaces free tier | Building; free-tier limits UNVERIFIED |
| LLM | `deepseek-v4.1-flash:free` via Token Harbor, OpenAI-compatible (`https://tokenharbor.ai/v1`) | Verified 2026-11-12: tool calling + image input work |

Model probe results (2026-11-12):

| Model | Tool calls | Image input | Latency (small prompt) |
|---|---|---|---|
| `deepseek-v4.1-flash:free` | Yes | Yes | ~2–3s |
| `deepseek-v4-flash:free` | Yes | No (HTTP 400: "does not accept image input") | ~3s |
| `mimo-v2.6-flash:free` | Yes | Yes | ~54–60s |
| `mimo-v2.5:free` | Yes | Yes | ~19–61s |

- The `:free` suffix is required — without it the request goes to the paid route.
- Free tier = rolling 7-day allowance, then rate-limit error. Never billed.
- Allowance is reported in response headers on DeepSeek routes: `x-th-free-used-pct`, `x-th-free-resets`. MiMo routes do not send these headers. The header reflects usage *before* the current call. Use it for the global budget (section 11).
- **The allowance is account-wide, not per model.** Burning tokens on `deepseek-v4.1-flash:free` moved `deepseek-v4-flash:free`'s counter equally (0% → 6%), and MiMo-only usage moved it too (6% → 7%). Whether MiMo tokens cost the same per token is unclear (the percentage is a whole number).
- **Size estimate: ~3M tokens / 7 days** (60k prompt tokens ≈ 2%; rounding gives a range of roughly 2.8M–3.3M). Estimate, not documented.
- **Fallback to MiMo does not add quota** — it only helps with outages or short-term rate limits. Quota exhaustion has to be handled by budgets, compact context, and prompt caching.
- Main model: `deepseek-v4.1-flash:free`. Fallback: `mimo-v2.5:free` (slow).
- Key lives in `backend/.env` (gitignored).

---

## 13. Build plan

Each step ends with something working and teaches one concept.

| # | Build | Concept |
|---|---|---|
| 0 | This document | Explaining design trade-offs |
| 1 | Test the model: tool calling? vision? limits? | Verifying API capabilities |
| 2 | Backend skeleton: FastAPI, job system, URL safety, reachability gatekeeper | Async Python, background jobs, SSRF |
| 3 | `open_page` tool + static checks | Tool design, structured facts |
| 4 | First agent loop: Quick mode, core checklist | Tool-calling loop, budgets, stopping |
| 5 | Scoring + report + frontend wiring with live progress | Structured output, streaming |
| 6 | Industry classification + profiles | Classify → route |
| 7 | Customer journey test with video proof | Agent planning, evidence |
| 8 | Domain intelligence | External data sources |
| 9 | Competitor comparison | Parallel audits |
| 10 | Abuse & cost controls | Rate limiting, budgets |
| 11 | Free deployment | Docker, hosting |

Progress (2026-11-12) — step 2 done:
- Job system: `POST /api/scans` → `job_id`; live progress over SSE (`/api/scans/{id}/events`, resumes via `Last-Event-ID`); max 2 scans at once, 20 waiting, per-mode time limit.
- URL safety gate: http/https on ports 80/443 only, no login details in URLs, every resolved IP must be public; checked before every redirect hop.
- DNS pinning: connections go only to the IPs the gate approved (blocks DNS rebinding).
- Reachability: up to 5 redirects recorded as evidence; retries for timeouts, dropped connections and 502/503/504; clear stop reasons (`not_found`, `unsafe_url`, `tls_error`, `unreachable`, `blocked`, `page_not_found`, `server_error`, `not_html`, `too_many_redirects`).
- Login walls, CAPTCHAs, parked and "under construction" pages need page content → handled with the AI check in a later step.

Progress (2026-11-12) — step 3, part 1 done: `open_page`
- Real browser: Playwright 1.65.1 (Chromium 158 headless shell), Pixel 7 phone profile (412×839), one fresh browser per scan.
- Why a browser: many sites build content with JavaScript. example.com: 27 words in the raw HTML, 133 in the browser. Every scan records both counts.
- Browser safety: all browser traffic goes through our own SOCKS5 proxy (`gate_proxy.py`), which runs the same safety gate on every connection and connects only to the approved IPs. WebRTC is kept on the proxy and QUIC is off (both use UDP, which would go around it).
- Proven by test: an attack page (img, css, iframe, fetch, beacon, WebSocket, WebRTC, script redirect, server redirect) reaches a private canary server from a plain browser, and nothing through the gate. Removing the WebRTC flag, opening the gate, or turning off Playwright's loopback routing each makes that test fail.
- The browser's own private-network protection blocked subresources from a public page, but not redirects of the whole tab or WebRTC. Without our gate, a redirect showed the private server's content in the tab.
- Facts per page: title, meta tags, headings (hidden ones kept, marked `visible: false`), links (internal or external, above the fold), buttons, forms, images (missing alt, broken), schema.org types, phone and email links, visible text, load timing (our measurement, not real visitors), console errors, failed requests, error responses, hosts contacted, bytes downloaded.
- Screenshots: first impression (before scrolling) and full page, saved top to bottom in 4,000 px segments (`<name>-full-<n>.jpg`) up to 40,000 px; a longer page is marked cut, with the height. Served at `/api/scans/{id}/files/{name}`.
- Pages beyond the homepage (2026-11-18): Standard and Deep choose them by rules, not the AI (`backend/app/pages.py`): the homepage's same-site links, one address per page (no fragments or tracking parameters, apex and www as one), files, logins and carts skipped, business pages (contact, pricing, booking, menu, services, about) first, then visible, above-the-fold and repeated links; sub-pages rank lower. They are visited in the same browser right after the homepage, within half the tier's time limit; a page that fails is recorded with its reason. Links on every visited page are checked (40 plus 20 per extra page). The AI review gets the pages as evidence (`page2`, `page3`, ...) and no longer opens pages itself.
- Found while testing: trying IPv4 first made GitHub's page 6–9× slower on a network with a poor IPv4 path (ready at 10–15s instead of ~1.6s). Addresses are now tried in the system's preferred order (RFC 6724).

Progress (2026-11-15) — step 3, part 2: static checks
- Links: up to 40 links per page (internal first), each through the safety gate. Results: ok, broken (404/410), server_error, domain_not_found, tls_error, unsafe_url, blocked (401/403/429, which means "can't tell" and isn't counted as broken).
- Technical SEO: robots.txt (search and AI crawler access for the homepage), sitemap (from robots.txt, else /sitemap.xml), noindex (meta tag and X-Robots-Tag header), canonical, title and description length, h1 count (visible and total), lang, viewport tag, schema.org types, images missing alt.
- Speed: Google's Lighthouse 13.6.0, run by us (mobile, simulated slow 4G, same lab test as PageSpeed) on a fresh full Chromium whose only way out is the safety gate. It runs after the browser visit, alongside the links and SEO checks, so the visit isn't slowed down. If Lighthouse warns the page never finished loading, the result is `unsure` and no claim is made (GitHub gave LCP 8.6s and 38.7s on two runs, both with that warning). Every result has a verify link to pagespeed.web.dev, which anyone can run free in a browser.
- Real-visitor data (CrUX) needs the PageSpeed Insights API. The key in `backend/.env` (`PAGESPEED_API_KEY`) gets 403 "Permission denied"; the Google Cloud project has no billing linked (suspected, unverified cause). The code uses the API automatically once a key works, and falls back to local Lighthouse otherwise.
- Verified on python.org: 40 links OK, robots.txt found, no sitemap (confirmed: /sitemap.xml is 404 and robots.txt names none).

**Throughout (from step 4):** evals on a small labeled set of sites (finding accuracy, score stability, cost and time per scan) and tracing (every tool call, tokens, cost, latency).

---

## 14. Open questions

- Exact size of the free 7-day allowance (only a percentage is exposed; estimate ~3M tokens) and whether MiMo tokens are weighted differently.
- Real token cost per scan mode (measure once the agent loop exists).
- Local dev port for the backend: 8000 (the frontend's default) is already used by another project on the dev machine.
- Free anonymous scans per day.
- Minimum coverage before showing a score.
- Final page caps per mode.
- Real-visitor speed data: needs a working PageSpeed Insights key (billing on the Google Cloud project, suspected).
- A browser visit that takes over 30s stops the whole scan as `unreachable`, even when the slowness is on our side of the network.
- Desktop screenshots as well as phone? Each needs its own page load.
- Chromium sandbox is off (Playwright default; Docker on free hosting likely can't run it). A browser exploit from a malicious site would run as our server user, with our secrets in reach. Options: keep Chromium updated, run the browser in a separate container without secrets.
- If a site's preferred address hangs instead of failing, the next address is tried only after 10s (no "Happy Eyeballs" racing yet).

---

## 15. Frontend

Wired to the real API (2026-11-15). The home page posts the scan and opens `/report/{job_id}`, which is both the live progress view and the report, so a refresh or a shared link always lands in the right state. Progress streams over SSE; a dropped stream reconnects with `Last-Event-ID`, and a lost scan (server restarted) shows a clear message. The report shows final URL and redirects, both screenshots, key facts, links, technical SEO and speed (lab and real-visitor data labeled separately, with a PageSpeed verify link). Score and findings show "coming soon" until those steps exist. Backend address: `NEXT_PUBLIC_API_URL` (build time); the backend allows the origin in `FRONTEND_ORIGIN`.

Redesign (2026-11-16): one accent colour, light and dark modes from the system setting, Geist type. The scan page is a client-facing timeline: `src/lib/scan-steps.ts` maps each backend progress message to a plain-language step (finding the site, phone visit, links, search engines, speed, review, write-up), the homepage screenshot appears as soon as the visit event carries it, and `src/lib/tips.ts` holds 67 tips grouped by step, shown without repeats in a scan. A tip states a number only when it is a published standard and names its source. The raw event log stays available as "Technical log". Home page imagery in `public/home/` is captured from real scans of example.com.

UI harness: `cd backend && uv run python ../scripts/ui_harness.py` starts both servers (ports 8813/3113 by default), runs every tier, an expired-certificate site, a mid-scan refresh (with reduced motion), an unknown report, a backend crash mid-scan, and phone width; it checks that the timeline, live screenshot and non-repeating tips appear, checks report and stop-card content against the API, and saves light and dark screenshots to `/tmp/glassbox-ui`. `--extra-sites` adds more sites.

Old known issues, all fixed: scripted fake log, unrecoverable error state, undefined `animate-scan`, timestamps recomputed per render, "Create Next App" title, dead "Deploy Fix Agents" button, Dockerfile in dev mode, the two lint warnings. ESLint and `tsc` now skip `backend/` (its `.venv` holds Playwright's bundled JS). The Dockerfile builds for production and `.dockerignore` keeps `backend/` (and its `.env`) out of the image.
