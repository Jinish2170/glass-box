import Image from "next/image";
import type { ReactNode } from "react";
import { ArrowUpRight } from "lucide-react";
import { FULL_PAGE_SEGMENT, fileUrl, type Hop, type IncompleteResult, type PageEntry, type PageVisit, type Speed, type StoppedResult } from "@/lib/api";
import { cn } from "@/lib/utils";

const STOP_TITLES: Record<string, string> = {
  not_found: "This address doesn't exist",
  unsafe_url: "We can't scan this address",
  tls_error: "Security certificate problem",
  unreachable: "The site isn't responding",
  blocked: "The site refused our visit",
  page_not_found: "Page not found",
  server_error: "The site's server is failing",
  not_html: "This isn't a web page",
  too_many_redirects: "The site redirects in a loop",
  http_error: "Unexpected answer from the site",
  render_failed: "The page didn't load properly",
};

const LINK_RESULTS: Record<string, string> = {
  ok: "Working",
  broken: "Broken (404/410)",
  server_error: "Server error",
  http_error: "Other error",
  domain_not_found: "Domain doesn't exist",
  tls_error: "Certificate problem",
  redirect_loop: "Redirect loop",
  unreachable: "Not responding",
  unsafe_url: "Not checked (private address)",
  blocked: "Refused our checker",
};

const EVIDENCE_LABELS: Record<string, string> = { url: "Address", status: "Status code", error: "Error" };

type Tone = "good" | "warn" | "bad" | "neutral";

const TONE_TEXT: Record<Tone, string> = { good: "text-good", warn: "text-warn", bad: "text-bad", neutral: "text-foreground" };
const TONE_DOT: Record<Tone, string> = { good: "bg-good", warn: "bg-warn", bad: "bg-bad", neutral: "bg-border-strong" };

export function formatMs(ms: number): string {
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
}

function formatBytes(bytes: number): string {
  return bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

const yesNo = (value: boolean) => (value ? "Yes" : "No");

function Section({ id, title, intro, children }: { id: string; title: string; intro?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-20 border-t border-border pt-8 sm:pt-10">
      <h2 className="text-xl font-semibold tracking-[-0.015em]">{title}</h2>
      {intro && <p className="mt-1.5 max-w-2xl text-[15px] leading-relaxed text-muted">{intro}</p>}
      <div className="mt-6">{children}</div>
    </section>
  );
}

type Row = [label: string, value: ReactNode, tone?: Tone];

function Facts({ rows, compact }: { rows: Row[]; compact?: boolean }) {
  return (
    <dl className="divide-y divide-border rounded-xl border border-border bg-surface">
      {rows.map(([label, value, tone]) => (
        <div
          key={label}
          className={cn(
            "grid gap-1 px-4 py-3 sm:gap-6",
            compact ? "sm:grid-cols-[minmax(0,9rem)_minmax(0,1fr)]" : "sm:grid-cols-[minmax(0,15rem)_minmax(0,1fr)]",
          )}
        >
          <dt className="text-sm text-muted">{label}</dt>
          <dd className={cn("flex min-w-0 items-baseline gap-2 break-words text-sm", tone ? TONE_TEXT[tone] : "text-foreground")}>
            {tone && tone !== "neutral" && <span aria-hidden="true" className={cn("relative top-[-1px] size-1.5 shrink-0 rounded-full", TONE_DOT[tone])} />}
            <span className="min-w-0">{value}</span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Verify({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="wrap-anywhere rounded-sm font-medium text-accent underline decoration-accent/30 underline-offset-4 hover:decoration-accent"
    >
      {children}
      <ArrowUpRight size={13} className="ml-0.5 inline align-[-1px]" aria-hidden="true" />
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}

export function Hops({ hops }: { hops: Hop[] }) {
  if (hops.length === 0) return null;
  return (
    <ol className="space-y-1 font-mono text-xs">
      {hops.map((hop, i) => (
        <li key={i} className="flex gap-3">
          <span className={cn("shrink-0 tabular-nums", hop.status >= 300 && hop.status < 400 ? "text-warn" : "text-good")}>{hop.status}</span>
          <span className="min-w-0 break-all text-foreground">{hop.url}</span>
          <span className="shrink-0 tabular-nums text-faint">{formatMs(hop.elapsed_ms)}</span>
        </li>
      ))}
    </ol>
  );
}

export function StopCard({ result, action }: { result: StoppedResult; action: ReactNode }) {
  const { hops, ...evidence } = result.evidence;
  return (
    <section className="rounded-2xl border border-warn/30 bg-warn-soft p-5 sm:p-8" data-testid="stop-card" data-reason={result.reason}>
      <p className="text-sm font-medium text-warn">The scan stopped early</p>
      <h2 className="mt-1.5 text-2xl font-semibold tracking-[-0.02em] text-balance">{STOP_TITLES[result.reason] ?? "We couldn't finish this scan"}</h2>
      <p className="mt-3 max-w-2xl leading-relaxed text-foreground">{result.message}</p>
      <h3 className="mb-3 mt-8 text-sm font-medium text-muted">What we saw</h3>
      <Facts
        rows={[
          ["Reason code", <code key="r" className="font-mono text-[13px]">{result.reason}</code>],
          ...Object.entries(evidence).map(([key, value]): Row => [
            EVIDENCE_LABELS[key] ?? key.replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase()),
            typeof value === "string" || typeof value === "number" ? String(value) : JSON.stringify(value),
          ]),
        ]}
      />
      {hops && hops.length > 0 && (
        <div className="mt-6">
          <h3 className="mb-3 text-sm font-medium text-muted">Addresses we followed</h3>
          <div className="rounded-xl border border-border bg-surface p-4">
            <Hops hops={hops} />
          </div>
        </div>
      )}
      <div className="mt-8">{action}</div>
    </section>
  );
}

/** Lighthouse's own score bands: 90 and above is good, 50 to 89 needs improvement, below 50 is poor. */
function scoreTone(score: number | null | undefined): Tone {
  if (score == null) return "neutral";
  return score >= 90 ? "good" : score >= 50 ? "warn" : "bad";
}

function Glance({ href, label, value, note, tone }: { href: string; label: string; value: string; note: string; tone: Tone }) {
  return (
    <a href={href} className="group block bg-surface p-4 transition-colors hover:bg-subtle sm:p-5">
      <p className="text-[13px] text-muted">{label}</p>
      <p className={cn("mt-2 flex items-center gap-2 text-2xl font-semibold tracking-[-0.02em]", TONE_TEXT[tone])}>
        {tone !== "neutral" && <span aria-hidden="true" className={cn("size-2 rounded-full", TONE_DOT[tone])} />}
        {value}
      </p>
      <p className="mt-1 text-[13px] text-muted">{note}</p>
    </a>
  );
}

const NAV = [
  ["overview", "At a glance"],
  ["findings", "Score and findings"],
  ["screenshots", "What a visitor sees"],
  ["pages", "Other pages"],
  ["links", "Links"],
  ["seo", "Search engines"],
  ["speed", "Speed"],
  ["facts", "Page details"],
] as const;

export function Report({ jobId, result }: { jobId: string; result: IncompleteResult }) {
  const { home, pages, seo, links, network, words, speed } = result;
  const { facts } = home;
  const viewport = home.device.viewport;
  const privateBlocked = network.refused.filter((r) => r.reason === "unsafe_url");
  const blockedAi = Object.entries(seo.robots_txt.ai_crawlers_allowed).filter(([, ok]) => !ok).map(([bot]) => bot);
  const blockedSearch = Object.entries(seo.robots_txt.search_crawlers_allowed).filter(([, ok]) => !ok).map(([bot]) => bot);
  const timing = facts.timing_ms;
  const failedRequests = home.problems.failed_requests.length + home.problems.error_responses.length;
  const labScore = speed.status === "checked" ? speed.lab?.performance_score : null;

  return (
    <div className="grid gap-10 lg:grid-cols-[11rem_minmax(0,1fr)] lg:gap-14" data-testid="report">
      <nav aria-label="Report sections" className="hidden lg:block">
        <ul className="sticky top-24 space-y-1 text-sm">
          {NAV.filter(([id]) => id !== "pages" || pages.length > 0).map(([id, label]) => (
            <li key={id}>
              <a href={`#${id}`} className="block rounded-md px-2 py-1 text-muted transition-colors hover:bg-subtle hover:text-foreground">
                {label}
              </a>
            </li>
          ))}
        </ul>
      </nav>

      <div className="min-w-0 space-y-12">
        <section id="overview" aria-label="At a glance" className="scroll-mt-20">
          <div className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-border bg-border xl:grid-cols-4">
            <Glance
              href="#links"
              label="Broken links"
              value={String(links.problems.length)}
              note={`of ${links.checked} link${links.checked === 1 ? "" : "s"} checked`}
              tone={links.problems.length ? "bad" : "good"}
            />
            <Glance
              href="#speed"
              label="Speed, lab test"
              value={labScore != null ? `${labScore}/100` : "No reading"}
              note={labScore != null ? "One simulated phone visit" : "The test didn't give a result"}
              tone={scoreTone(labScore)}
            />
            <Glance
              href="#seo"
              label="Can appear on Google"
              value={seo.indexing.noindex ? "No" : "Yes"}
              note={seo.indexing.noindex ? "The page asks to be left out" : "No noindex setting found"}
              tone={seo.indexing.noindex ? "bad" : "good"}
            />
            <Glance
              href="#seo"
              label="Secure connection"
              value={seo.page.https ? "Yes" : "No"}
              note={seo.page.https ? "Served over HTTPS" : "Browsers mark it Not secure"}
              tone={seo.page.https ? "good" : "bad"}
            />
          </div>
        </section>

        <Section id="findings" title="Score and findings">
          <div className="rounded-xl border border-dashed border-border-strong p-5">
            <p className="text-sm font-medium">Coming soon</p>
            <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted">
              The step that scores the site and writes findings isn&apos;t built yet, so this report shows only what we measured. No
              score is shown rather than a made-up one.
            </p>
          </div>
        </Section>

        <Section
          id="screenshots"
          title="What a visitor sees"
          intro={`Captured on a ${home.device.name}-sized screen (${viewport.width}×${viewport.height}), the way a customer on a phone first meets your site.`}
        >
          <div className="grid gap-8 sm:grid-cols-2">
            <FirstScreen jobId={jobId} visit={home} />
            <FullPage jobId={jobId} visit={home} />
          </div>
        </Section>

        {pages.length > 0 && (
          <Section
            id="pages"
            title="Other pages we visited"
            intro="Chosen by fixed rules from your homepage's links: the pages customers look for first, like contact, services and about, opened on the same phone."
          >
            <div className="space-y-6">
              {pages.map((entry) => (
                <PageCard key={entry.name} jobId={jobId} entry={entry} />
              ))}
            </div>
          </Section>
        )}

        <Section
          id="links"
          title="Links"
          intro={
            <>
              We opened {links.checked} of the {links.checked + links.skipped} links on{" "}
              {pages.length > 0 ? "the pages we visited" : "your homepage"} (your own pages first) to see where each one leads.
            </>
          }
        >
          <ul className="mb-5 flex flex-wrap gap-2">
            {Object.entries(links.counts).map(([kind, count]) => (
              <li
                key={kind}
                className={cn(
                  "rounded-full px-3 py-1 text-[13px] font-medium",
                  kind === "ok" ? "bg-good-soft text-good" : kind === "blocked" ? "bg-subtle text-muted" : "bg-bad-soft text-bad",
                )}
              >
                {LINK_RESULTS[kind] ?? kind}: {count}
              </li>
            ))}
          </ul>
          {links.problems.length > 0 ? (
            <ul className="divide-y divide-border rounded-xl border border-border bg-surface">
              {links.problems.map((link) => (
                <li key={link.url} className="flex flex-col gap-1 px-4 py-3 text-sm sm:flex-row sm:items-baseline sm:gap-4">
                  <span className="shrink-0 font-medium text-bad sm:w-44">
                    {LINK_RESULTS[link.result] ?? link.result}
                    {link.status != null && <span className="font-normal text-muted"> · {link.status}</span>}
                  </span>
                  <span className="min-w-0">
                    <Verify href={link.url}>{link.url}</Verify>
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">No broken links found.</p>
          )}
          {links.counts.blocked ? (
            <p className="mt-4 max-w-2xl text-[13px] leading-relaxed text-muted">
              &quot;Refused our checker&quot; means the other site needs a login or blocks automated visits. We can&apos;t tell if those
              links work, so they aren&apos;t counted as broken.
            </p>
          ) : null}
        </Section>

        <Section id="seo" title="Search engines" intro="The technical settings that decide whether Google and others can find, read and show this page.">
          <Facts
            rows={[
              ["Secure (HTTPS)", yesNo(seo.page.https), seo.page.https ? "good" : "bad"],
              [
                "Hidden from Google (noindex)",
                seo.indexing.noindex
                  ? `Yes (${[seo.indexing.meta_robots && `meta: ${seo.indexing.meta_robots}`, seo.indexing.x_robots_tag && `header: ${seo.indexing.x_robots_tag}`].filter(Boolean).join("; ")})`
                  : "No",
                seo.indexing.noindex ? "bad" : "good",
              ],
              [
                "robots.txt",
                seo.robots_txt.found ? (
                  <Verify href={seo.robots_txt.url}>Found</Verify>
                ) : (
                  `Missing${seo.robots_txt.status ? ` (status ${seo.robots_txt.status})` : ""}`
                ),
              ],
              [
                "Sitemap",
                seo.sitemap.found ? (
                  <Verify href={seo.sitemap.url}>
                    {`Found, ${seo.sitemap.entries}${seo.sitemap.entries_cut ? "+" : ""} ${seo.sitemap.is_index ? "sitemaps" : "pages"}`}
                  </Verify>
                ) : (
                  `Not found (tried ${seo.sitemap.tried.join(", ") || "nothing"})`
                ),
                seo.sitemap.found ? "good" : "warn",
              ],
              ["Search crawlers blocked", blockedSearch.join(", ") || "None", blockedSearch.length ? "bad" : undefined],
              ["AI crawlers blocked", blockedAi.join(", ") || "None"],
              [
                "Canonical address",
                seo.indexing.canonical
                  ? `${seo.indexing.canonical}${seo.indexing.canonical_points_elsewhere ? " (points to another page)" : ""}`
                  : "Not set",
              ],
              ["Title", `${seo.page.title || "None"} (${seo.page.title_length} characters)`, seo.page.title ? undefined : "bad"],
              [
                "Meta description",
                seo.page.meta_description ? `${seo.page.meta_description} (${seo.page.meta_description_length} characters)` : "None",
                seo.page.meta_description ? undefined : "warn",
              ],
              ["Main headings (H1)", `${seo.page.h1_visible_count} visible, ${seo.page.h1_count} total`, seo.page.h1_visible_count ? undefined : "warn"],
              ["Phone-friendly viewport tag", yesNo(seo.page.mobile_viewport_tag), seo.page.mobile_viewport_tag ? "good" : "bad"],
              ["Structured data (schema.org)", seo.page.structured_data_types.join(", ") || "None"],
            ]}
          />
        </Section>

        <SpeedSection speed={speed} />

        <Section id="facts" title="Page details" intro="Everything else we recorded on this visit, for anyone who wants to dig in.">
          <Facts
            rows={[
              ["Page title", facts.title || "None"],
              ["Language", facts.lang ?? "Not declared"],
              ["Words a visitor sees", words.in_browser.toLocaleString("en-US")],
              ["Words in the raw HTML", `${words.raw_html.toLocaleString("en-US")} (what crawlers that skip JavaScript can read)`],
              ["Downloaded", `${formatBytes(network.downloaded_bytes)} from ${Object.keys(network.hosts).length} host(s)`],
              [
                "Load timing (our one visit, not real visitors)",
                [timing.first_byte != null && `first byte ${formatMs(timing.first_byte)}`, timing.loaded != null && `loaded ${formatMs(timing.loaded)}`]
                  .filter(Boolean)
                  .join(", ") || "Not measured",
              ],
              [
                "Images",
                `${facts.images.total} total, ${facts.images.missing_alt} missing alt text, ${facts.images.broken} broken`,
                facts.images.broken ? "bad" : facts.images.missing_alt ? "warn" : undefined,
              ],
              ["Forms / buttons", `${facts.forms.length} / ${facts.buttons.length}`],
              ["Tap-to-call links", home.contact.phone_links.join(", ") || "None"],
              ["Email links", home.contact.email_links.join(", ") || "None"],
              ["Browser console errors", String(home.problems.console_errors.length), home.problems.console_errors.length ? "warn" : undefined],
              ["Failed requests", String(failedRequests), failedRequests ? "warn" : undefined],
              ["Private connections blocked", privateBlocked.length ? privateBlocked.map((r) => r.host).join(", ") : "None attempted"],
            ]}
          />
        </Section>
      </div>
    </div>
  );
}

function FirstScreen({ jobId, visit, small }: { jobId: string; visit: PageVisit; small?: boolean }) {
  const { width, height } = visit.device.viewport;
  return (
    <figure>
      <a
        href={fileUrl(jobId, visit.screenshots.top)}
        target="_blank"
        rel="noopener noreferrer"
        className={cn("mx-auto block rounded-[30px] border border-border-strong bg-surface p-1.5 shadow-card", small ? "max-w-[200px]" : "max-w-[280px]")}
      >
        <Image
          unoptimized
          src={fileUrl(jobId, visit.screenshots.top)}
          alt={`First screen of ${visit.url} on a phone`}
          width={width}
          height={height}
          className="h-auto w-full rounded-[24px]"
        />
      </a>
      <figcaption className="mt-3 text-center text-[13px] text-muted">First screen, before scrolling</figcaption>
    </figure>
  );
}

/** The whole page, saved in segments top to bottom, stacked back into one scrollable picture. */
function FullPage({ jobId, visit, small }: { jobId: string; visit: PageVisit; small?: boolean }) {
  const { full, full_height, full_page_cut } = visit.screenshots;
  const px = (n: number) => `${n.toLocaleString("en-US")} px`;
  return (
    <figure>
      <div
        className={cn(
          "mx-auto overflow-y-auto rounded-2xl border border-border-strong bg-surface shadow-card",
          small ? "max-h-[420px] max-w-[200px]" : "max-h-[560px] max-w-[280px]",
        )}
        data-testid="full-page"
      >
        {full.map((name, i) => (
          <Image
            key={name}
            unoptimized
            src={fileUrl(jobId, name)}
            alt={i === 0 ? `Full page of ${visit.url} on a phone` : ""}
            width={visit.device.viewport.width}
            height={Math.min(FULL_PAGE_SEGMENT, full_height - i * FULL_PAGE_SEGMENT)}
            className="block h-auto w-full"
          />
        ))}
      </div>
      <figcaption className="mt-3 text-center text-[13px] text-muted text-balance">
        {full_page_cut ? (
          <span className="text-warn">
            Cut at {px(full_height)}: the page is {px(visit.facts.page_height)} tall and we save up to {px(full_height)}.
          </span>
        ) : (
          `Full page, all ${px(full_height)}; scroll inside the frame.`
        )}{" "}
        {full.length === 1 ? (
          <Verify href={fileUrl(jobId, full[0])}>Open full size</Verify>
        ) : (
          <>
            Full size, top to bottom:{" "}
            {full.map((name, i) => (
              <span key={name}>
                {i > 0 && ", "}
                <Verify href={fileUrl(jobId, name)}>{`part ${i + 1}`}</Verify>
              </span>
            ))}
          </>
        )}
      </figcaption>
    </figure>
  );
}

function PageCard({ jobId, entry }: { jobId: string; entry: PageEntry }) {
  const visit = entry.page;
  return (
    <article className="rounded-2xl border border-border bg-surface p-5 sm:p-6" data-testid="visited-page" data-page={entry.name}>
      <p className="text-[13px] font-medium text-accent">{entry.label}</p>
      <h3 className="mt-1 font-semibold">{visit?.facts.title || entry.label}</h3>
      <p className="mt-1 text-[13px] text-muted">
        <Verify href={visit?.url ?? entry.url}>{visit?.url ?? entry.url}</Verify>
      </p>
      {!visit ? (
        <p className="mt-4 text-sm text-warn">We couldn&apos;t open this page: {entry.error}</p>
      ) : (
        <div className="mt-6 grid gap-8 sm:grid-cols-2 lg:grid-cols-[200px_200px_minmax(0,1fr)]">
          <FirstScreen jobId={jobId} visit={visit} small />
          <FullPage jobId={jobId} visit={visit} small />
          <div className="sm:col-span-2 lg:col-span-1">
            <PageFacts visit={visit} />
          </div>
        </div>
      )}
    </article>
  );
}

function PageFacts({ visit }: { visit: PageVisit }) {
  const { facts, problems, contact } = visit;
  const failed = problems.failed_requests.length + problems.error_responses.length;
  return (
    <Facts
      compact
      rows={[
        ["Answer", visit.status == null ? "Unknown" : String(visit.status), visit.status != null && visit.status >= 400 ? "bad" : undefined],
        ["Words a visitor sees", facts.word_count.toLocaleString("en-US"), facts.word_count < 50 ? "warn" : undefined],
        ["Links / forms / buttons", `${facts.links.length} / ${facts.forms.length} / ${facts.buttons.length}`],
        ["Tap-to-call links", contact.phone_links.join(", ") || "None"],
        ["Email links", contact.email_links.join(", ") || "None"],
        [
          "Images",
          `${facts.images.total} total, ${facts.images.missing_alt} missing alt text, ${facts.images.broken} broken`,
          facts.images.broken ? "bad" : facts.images.missing_alt ? "warn" : undefined,
        ],
        ["Console errors", String(problems.console_errors.length), problems.console_errors.length ? "warn" : undefined],
        ["Failed requests", String(failed), failed ? "warn" : undefined],
      ]}
    />
  );
}

const LAB_LABELS: [keyof NonNullable<Speed["lab"]>["metrics"], string][] = [
  ["lcp_ms", "Main content shown (LCP)"],
  ["fcp_ms", "First content shown (FCP)"],
  ["tbt_ms", "Time blocked (TBT)"],
  ["cls", "Layout shift (CLS)"],
  ["speed_index_ms", "Speed Index"],
];

const FIELD_LABELS: [keyof NonNullable<Speed["field"]>["metrics"], string][] = [
  ["lcp_ms", "Main content shown (LCP)"],
  ["inp_ms", "Response to taps (INP)"],
  ["cls", "Layout shift (CLS)"],
  ["fcp_ms", "First content shown (FCP)"],
  ["ttfb_ms", "Server response (TTFB)"],
];

const metricValue = (key: string, value: number) => (key === "cls" ? value.toFixed(3) : formatMs(value));

const RATING_TONE: Record<string, Tone> = { FAST: "good", GOOD: "good", AVERAGE: "warn", NEEDS_IMPROVEMENT: "warn", SLOW: "bad", POOR: "bad" };

function SpeedCard({ title, note, children, testId }: { title: string; note: ReactNode; children: ReactNode; testId: string }) {
  return (
    <div className="flex flex-col rounded-xl border border-border bg-surface p-5" data-testid={testId}>
      <h3 className="font-medium">{title}</h3>
      <p className="mt-1 text-[13px] leading-relaxed text-muted">{note}</p>
      <div className="mt-5 flex-1">{children}</div>
    </div>
  );
}

function MetricList({ rows }: { rows: [string, string, Tone?][] }) {
  return (
    <dl className="divide-y divide-border text-sm">
      {rows.map(([label, value, tone]) => (
        <div key={label} className="flex items-baseline justify-between gap-4 py-2">
          <dt className="text-muted">{label}</dt>
          <dd className={cn("shrink-0 tabular-nums", tone ? TONE_TEXT[tone] : "text-foreground")}>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function SpeedSection({ speed }: { speed: Speed }) {
  const verify = <Verify href={speed.verify_link}>Run Google&apos;s PageSpeed test on this page yourself</Verify>;
  const intro = "How quickly the page becomes usable on a phone. A lab test and real visitors are different things, so they're shown apart.";
  if (speed.status !== "checked" || !speed.lab || !speed.field) {
    return (
      <Section id="speed" title="Speed" intro={intro}>
        <p className="mb-3 text-sm">No speed result we can stand behind: {speed.reason ?? "the test didn't finish"}.</p>
        <p className="text-sm">{verify}</p>
      </Section>
    );
  }
  const { lab, field } = speed;
  const tone = scoreTone(lab.performance_score);
  return (
    <Section id="speed" title="Speed" intro={intro}>
      <div className="grid gap-4 md:grid-cols-2">
        <SpeedCard
          testId="speed-lab"
          title="Lab test"
          note={
            <>
              One simulated visit by {speed.source === "lighthouse" ? "Google Lighthouse, run by us" : "Google PageSpeed Insights"}: a
              mid-range phone on slow 4G. Not real visitors.
            </>
          }
        >
          <p className={cn("text-5xl font-semibold tracking-[-0.03em] tabular-nums", TONE_TEXT[tone])}>
            {lab.performance_score ?? "?"}
            <span className="ml-1 text-lg font-normal tracking-normal text-muted">/100</span>
          </p>
          <p className="mb-4 mt-1 text-xs text-muted">Lighthouse counts 90 and above as good, 50 to 89 as needing work.</p>
          <MetricList rows={LAB_LABELS.filter(([key]) => lab.metrics[key] != null).map(([key, label]) => [label, metricValue(key, lab.metrics[key]!)])} />
        </SpeedCard>
        <SpeedCard
          testId="speed-field"
          title="Real visitors"
          note={
            field.scope ? (
              <>
                Google&apos;s Chrome data for {field.scope === "page" ? "this page" : "the whole site (this page has too few visits)"}, 75th
                percentile of real loads.
              </>
            ) : (
              "Measured by Google from people who actually visit, when there are enough of them."
            )
          }
        >
          {field.scope ? (
            <MetricList
              rows={FIELD_LABELS.filter(([key]) => field.metrics[key]).map(([key, label]) => {
                const metric = field.metrics[key]!;
                return [
                  label,
                  `${metricValue(key, metric.p75)}${metric.rating ? ` (${metric.rating.toLowerCase().replaceAll("_", " ")})` : ""}`,
                  metric.rating ? RATING_TONE[metric.rating] : undefined,
                ];
              })}
            />
          ) : (
            <p className="rounded-lg bg-subtle p-4 text-sm leading-relaxed text-muted">
              {speed.source === "lighthouse"
                ? "Not available: real-visitor data needs Google's PageSpeed Insights API, which isn't connected yet."
                : "Google has no real-visitor data for this site, which usually means it gets too few Chrome visits to measure."}
            </p>
          )}
        </SpeedCard>
      </div>
      <p className="mt-5 text-sm">{verify}</p>
      {speed.measured_at && <p className="mt-1 text-xs text-faint">Tested {new Date(speed.measured_at).toUTCString()}.</p>}
    </Section>
  );
}
