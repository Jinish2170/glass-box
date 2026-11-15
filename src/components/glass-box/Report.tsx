import Image from "next/image";
import type { ReactNode } from "react";
import { ExternalLink, FileSearch, Gauge, Image as ImageIcon, Link2, Search, ShieldAlert, Sparkles } from "lucide-react";
import { fileUrl, type Hop, type IncompleteResult, type Speed, type StoppedResult } from "@/lib/api";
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

export function formatMs(ms: number): string {
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
}

function formatBytes(bytes: number): string {
  return bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function Section({ title, icon, children, id }: { title: string; icon: ReactNode; children: ReactNode; id?: string }) {
  return (
    <section id={id} className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 sm:p-6">
      <h2 className="mb-4 flex items-center gap-2 text-sm font-bold uppercase tracking-wide text-slate-300">
        {icon} {title}
      </h2>
      {children}
    </section>
  );
}

function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
      {rows.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-xs text-slate-500">{label}</dt>
          <dd className="break-words text-sm text-slate-200">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Verify({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="wrap-anywhere text-blue-400 hover:underline">
      {children}
      <ExternalLink size={12} className="ml-1 inline align-baseline" />
    </a>
  );
}

const yesNo = (value: boolean) => (value ? "Yes" : "No");

export function Hops({ hops }: { hops: Hop[] }) {
  if (hops.length === 0) return null;
  return (
    <ol className="space-y-1 font-mono text-xs">
      {hops.map((hop, i) => (
        <li key={i} className="flex gap-2">
          <span className={cn("shrink-0", hop.status >= 300 && hop.status < 400 ? "text-yellow-400" : "text-green-400")}>{hop.status}</span>
          <span className="min-w-0 break-all text-slate-300">{hop.url}</span>
          <span className="shrink-0 text-slate-500">{formatMs(hop.elapsed_ms)}</span>
        </li>
      ))}
    </ol>
  );
}

export function StopCard({ result }: { result: StoppedResult }) {
  const { hops, ...evidence } = result.evidence;
  return (
    <section className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 sm:p-6" data-testid="stop-card">
      <h2 className="mb-2 flex items-center gap-2 text-lg font-bold text-amber-300">
        <ShieldAlert size={20} /> {STOP_TITLES[result.reason] ?? "The scan stopped early"}
      </h2>
      <p className="mb-4 text-slate-200">{result.message}</p>
      <h3 className="mb-2 text-xs uppercase tracking-wide text-slate-500">Evidence</h3>
      <Facts
        rows={[
          ["Reason code", <code key="r">{result.reason}</code>],
          ...Object.entries(evidence).map(([key, value]): [string, ReactNode] => [
            key.replaceAll("_", " "),
            typeof value === "string" || typeof value === "number" ? String(value) : JSON.stringify(value),
          ]),
        ]}
      />
      {hops && hops.length > 0 && (
        <div className="mt-4">
          <h3 className="mb-2 text-xs uppercase tracking-wide text-slate-500">Addresses we followed</h3>
          <Hops hops={hops} />
        </div>
      )}
    </section>
  );
}

export function Report({ jobId, result }: { jobId: string; result: IncompleteResult }) {
  const { home, seo, links, network, words } = result;
  const { facts } = home;
  const viewport = home.device.viewport;
  const fullHeight = Math.min(facts.page_height, 12000);
  const privateBlocked = network.refused.filter((r) => r.reason === "unsafe_url");
  const blockedAi = Object.entries(seo.robots_txt.ai_crawlers_allowed).filter(([, ok]) => !ok).map(([bot]) => bot);
  const blockedSearch = Object.entries(seo.robots_txt.search_crawlers_allowed).filter(([, ok]) => !ok).map(([bot]) => bot);
  const timing = facts.timing_ms;

  return (
    <div className="space-y-6" data-testid="report">
      <Section title="Score and findings" icon={<Sparkles size={16} />} id="findings">
        <p className="text-sm text-slate-400">
          Coming soon. The step that scores the site and writes findings isn&apos;t built yet, so this report shows only
          what we measured. No score is shown rather than a made-up one.
        </p>
      </Section>

      <Section title="What a visitor sees" icon={<ImageIcon size={16} />} id="screenshots">
        <div className="grid gap-6 md:grid-cols-2">
          <figure className="space-y-2">
            <a href={fileUrl(jobId, home.screenshots.top)} target="_blank" rel="noopener noreferrer">
              <Image
                unoptimized
                src={fileUrl(jobId, home.screenshots.top)}
                alt={`First screen of ${home.url} on a phone`}
                width={viewport.width}
                height={viewport.height}
                className="mx-auto h-auto w-full max-w-[320px] rounded-lg border border-slate-800"
              />
            </a>
            <figcaption className="text-center text-xs text-slate-500">
              First impression, before scrolling. {home.device.name}, {viewport.width}×{viewport.height}.
            </figcaption>
          </figure>
          <figure className="space-y-2">
            <div className="mx-auto max-h-[560px] max-w-[320px] overflow-y-auto rounded-lg border border-slate-800">
              <Image
                unoptimized
                src={fileUrl(jobId, home.screenshots.full)}
                alt={`Full page of ${home.url} on a phone`}
                width={viewport.width}
                height={fullHeight}
                className="h-auto w-full"
              />
            </div>
            <figcaption className="text-center text-xs text-slate-500">
              Full page (scroll inside the frame)
              {home.screenshots.full_page_cut ? `, cut at ${fullHeight.toLocaleString("en-US")} px` : ""}.{" "}
              <Verify href={fileUrl(jobId, home.screenshots.full)}>Open full size</Verify>
            </figcaption>
          </figure>
        </div>
      </Section>

      <Section title="Key facts" icon={<FileSearch size={16} />} id="facts">
        <Facts
          rows={[
            ["Page title", facts.title || "None"],
            ["Language", facts.lang ?? "Not declared"],
            ["Words a visitor sees", words.in_browser.toLocaleString("en-US")],
            [
              "Words in the raw HTML",
              `${words.raw_html.toLocaleString("en-US")} (what crawlers that skip JavaScript can read)`,
            ],
            ["Downloaded", `${formatBytes(network.downloaded_bytes)} from ${Object.keys(network.hosts).length} host(s)`],
            [
              "Load timing (our one visit, not real visitors)",
              [
                timing.first_byte != null && `first byte ${formatMs(timing.first_byte)}`,
                timing.loaded != null && `loaded ${formatMs(timing.loaded)}`,
              ]
                .filter(Boolean)
                .join(", ") || "Not measured",
            ],
            ["Images", `${facts.images.total} total, ${facts.images.missing_alt} missing alt text, ${facts.images.broken} broken`],
            ["Forms / buttons", `${facts.forms.length} / ${facts.buttons.length}`],
            ["Tap-to-call links", home.contact.phone_links.join(", ") || "None"],
            ["Email links", home.contact.email_links.join(", ") || "None"],
            ["Browser console errors", String(home.problems.console_errors.length)],
            ["Failed requests", String(home.problems.failed_requests.length + home.problems.error_responses.length)],
            [
              "Private connections blocked",
              privateBlocked.length ? privateBlocked.map((r) => r.host).join(", ") : "None attempted",
            ],
          ]}
        />
      </Section>

      <Section title="Links" icon={<Link2 size={16} />} id="links">
        <p className="mb-3 text-sm text-slate-300">
          Checked {links.checked} of {links.checked + links.skipped} links on the page (up to 40, the site&apos;s own first).
        </p>
        <ul className="mb-4 flex flex-wrap gap-2">
          {Object.entries(links.counts).map(([result, count]) => (
            <li
              key={result}
              className={cn(
                "rounded-full border px-3 py-1 text-xs",
                result === "ok" ? "border-green-500/30 text-green-300" : result === "blocked" ? "border-slate-600 text-slate-300" : "border-red-500/30 text-red-300",
              )}
            >
              {LINK_RESULTS[result] ?? result}: {count}
            </li>
          ))}
        </ul>
        {links.problems.length > 0 ? (
          <ul className="space-y-2">
            {links.problems.map((link) => (
              <li key={link.url} className="text-sm">
                <span className="text-red-300">{LINK_RESULTS[link.result] ?? link.result}</span>
                {link.status != null && <span className="text-slate-500"> (status {link.status})</span>}{" "}
                <Verify href={link.url}>{link.url}</Verify>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-slate-400">No broken links found.</p>
        )}
        {links.counts.blocked ? (
          <p className="mt-3 text-xs text-slate-500">
            &quot;Refused our checker&quot; means the other site needs a login or blocks automated visits. We can&apos;t tell
            if those links work, so they aren&apos;t counted as broken.
          </p>
        ) : null}
      </Section>

      <Section title="Search engines (technical SEO)" icon={<Search size={16} />} id="seo">
        <Facts
          rows={[
            ["Secure (HTTPS)", yesNo(seo.page.https)],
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
            ],
            [
              "Hidden from Google (noindex)",
              seo.indexing.noindex
                ? `Yes (${[seo.indexing.meta_robots && `meta: ${seo.indexing.meta_robots}`, seo.indexing.x_robots_tag && `header: ${seo.indexing.x_robots_tag}`].filter(Boolean).join("; ")})`
                : "No",
            ],
            ["Search crawlers blocked", blockedSearch.join(", ") || "None"],
            ["AI crawlers blocked", blockedAi.join(", ") || "None"],
            [
              "Canonical address",
              seo.indexing.canonical
                ? `${seo.indexing.canonical}${seo.indexing.canonical_points_elsewhere ? " (points to another page)" : ""}`
                : "Not set",
            ],
            ["Title", `${seo.page.title || "None"} (${seo.page.title_length} characters)`],
            [
              "Meta description",
              seo.page.meta_description ? `${seo.page.meta_description} (${seo.page.meta_description_length} characters)` : "None",
            ],
            ["Main headings (H1)", `${seo.page.h1_visible_count} visible, ${seo.page.h1_count} total`],
            ["Phone-friendly viewport tag", yesNo(seo.page.mobile_viewport_tag)],
            ["Structured data (schema.org)", seo.page.structured_data_types.join(", ") || "None"],
          ]}
        />
      </Section>

      <SpeedSection speed={result.speed} />
    </div>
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

function SpeedSection({ speed }: { speed: Speed }) {
  const verify = <Verify href={speed.verify_link}>Run Google&apos;s PageSpeed test on this page yourself</Verify>;
  if (speed.status !== "checked" || !speed.lab || !speed.field) {
    return (
      <Section title="Speed" icon={<Gauge size={16} />} id="speed">
        <p className="mb-3 text-sm text-slate-300">No speed result we can stand behind: {speed.reason ?? "the test didn't finish"}.</p>
        <p className="text-sm">{verify}</p>
      </Section>
    );
  }
  const { lab, field } = speed;
  return (
    <Section title="Speed" icon={<Gauge size={16} />} id="speed">
      <div className="grid gap-4 md:grid-cols-2">
        <div className="rounded-lg border border-slate-800 p-4" data-testid="speed-lab">
          <h3 className="text-sm font-semibold text-white">Lab test</h3>
          <p className="mb-3 text-xs text-slate-500">
            One simulated visit by {speed.source === "lighthouse" ? "Google Lighthouse, run by us" : "Google PageSpeed Insights"}:
            a mid-range phone on slow 4G. Not real visitors.
          </p>
          <p className="mb-3 text-3xl font-black text-white">
            {lab.performance_score ?? "?"}
            <span className="text-base font-normal text-slate-500">/100</span>
          </p>
          <Facts rows={LAB_LABELS.filter(([key]) => lab.metrics[key] != null).map(([key, label]) => [label, metricValue(key, lab.metrics[key]!)])} />
        </div>
        <div className="rounded-lg border border-slate-800 p-4" data-testid="speed-field">
          <h3 className="text-sm font-semibold text-white">Real visitors</h3>
          {field.scope ? (
            <>
              <p className="mb-3 text-xs text-slate-500">
                Google&apos;s Chrome data for {field.scope === "page" ? "this page" : "the whole site (this page has too few visits)"}, 75th
                percentile of real loads.
              </p>
              <Facts
                rows={FIELD_LABELS.filter(([key]) => field.metrics[key]).map(([key, label]) => {
                  const metric = field.metrics[key]!;
                  return [label, `${metricValue(key, metric.p75)}${metric.rating ? ` (${metric.rating.toLowerCase().replaceAll("_", " ")})` : ""}`];
                })}
              />
            </>
          ) : (
            <p className="text-sm text-slate-400">
              {speed.source === "lighthouse"
                ? "Not available: real-visitor data needs Google's PageSpeed Insights API, which isn't connected yet."
                : "Google has no real-visitor data for this site, which usually means it gets too few Chrome visits to measure."}
            </p>
          )}
        </div>
      </div>
      <p className="mt-4 text-sm">{verify}</p>
      {speed.measured_at && <p className="mt-1 text-xs text-slate-500">Tested {new Date(speed.measured_at).toUTCString()}.</p>}
    </Section>
  );
}
