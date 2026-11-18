import Image from "next/image";
import ScanForm from "@/components/glass-box/ScanForm";
import { SiteFooter, SiteHeader, buttonClass } from "@/components/glass-box/chrome";

const STEPS = [
  {
    title: "We visit like a customer",
    body: "A real browser opens your homepage on a phone-sized screen and saves what a visitor sees, from the first screen to the footer.",
  },
  {
    title: "We open every link",
    body: "Each link on the page is followed to confirm it still leads somewhere that works, including the ones to other sites.",
  },
  {
    title: "We read it like a search engine",
    body: "Your robots.txt, sitemap, page title, headings and the settings that decide whether people can find you on Google.",
  },
  {
    title: "We time it",
    body: "Google Lighthouse loads the page as a mid-range phone on a slow 4G connection and scores how quickly it becomes usable.",
  },
];

const PROMISES = [
  {
    title: "Screenshots as proof",
    body: "The first screen and the full page, exactly as the phone showed them. Open them full size and judge for yourself.",
  },
  {
    title: "Lab and real visitors, kept apart",
    body: "A lab test is labeled as one simulated visit. Google's real-visitor data appears separately, and only when it exists.",
  },
  {
    title: "A link to check every fact",
    body: "Broken links, your robots.txt, Google's own speed test: each section links to the source so anyone can confirm it.",
  },
];

type ShotProps = { name: string; alt: string; width: number; height: number; sizes?: string; className?: string };

function Shot({ name, alt, width, height, sizes, className }: ShotProps) {
  return (
    <div className={className}>
      <Image src={`/home/${name}-light.png`} alt={alt} width={width} height={height} sizes={sizes} className="h-auto w-full dark:hidden" />
      <Image src={`/home/${name}-dark.png`} alt="" width={width} height={height} sizes={sizes} className="hidden h-auto w-full dark:block" />
    </div>
  );
}

export default function Home() {
  return (
    <>
      <SiteHeader>
        <a href="#how" className={buttonClass("ghost", "sm")}>
          How it works
        </a>
        <a href="#report" className={buttonClass("ghost", "sm")}>
          The report
        </a>
      </SiteHeader>

      <main className="flex-1">
        <section className="relative overflow-hidden border-b border-border">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 [background-image:linear-gradient(var(--border)_1px,transparent_1px),linear-gradient(90deg,var(--border)_1px,transparent_1px)] [background-size:56px_56px] [mask-image:radial-gradient(ellipse_70%_60%_at_50%_0%,black,transparent)] opacity-60"
          />
          <div className="relative mx-auto grid max-w-6xl items-center gap-16 px-4 pb-20 pt-14 sm:px-6 sm:pb-24 sm:pt-20 lg:grid-cols-[minmax(0,1fr)_300px]">
            <div className="max-w-2xl">
              <p className="mb-5 text-sm font-medium text-accent">Website audit, with the evidence attached</p>
              <h1 className="text-[40px] font-semibold leading-[1.04] tracking-[-0.035em] text-balance sm:text-6xl">
                See your website the way your customers do.
              </h1>
              <p className="mt-5 text-lg leading-relaxed text-muted text-pretty">
                Paste an address. Glass Box opens it on a phone, checks every link, reads it like a search engine and times it
                with Google&apos;s own test. Every fact comes with proof you can check yourself.
              </p>
              <div className="mt-10">
                <ScanForm />
              </div>
              <p className="mt-4 text-[13px] text-faint">No sign-up. Quick scans finish within three minutes.</p>
            </div>
            <figure className="hidden lg:block">
              <div className="rounded-[44px] border border-border-strong bg-surface p-2 shadow-card">
                <Shot
                  name="scan"
                  alt="A Glass Box scan in progress on a phone, timing how fast example.com loads"
                  width={390}
                  height={844}
                  sizes="300px"
                  className="overflow-hidden rounded-[36px] border border-border"
                />
              </div>
              <figcaption className="mt-4 text-center text-[13px] text-muted">A real scan of example.com, during the speed test</figcaption>
            </figure>
          </div>
        </section>

        <section id="how" className="scroll-mt-16 border-b border-border">
          <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6 sm:py-24">
            <h2 className="max-w-xl text-3xl font-semibold tracking-[-0.025em] text-balance sm:text-4xl">What happens when you press Scan</h2>
            <p className="mt-3 max-w-xl text-muted">
              Four checks, run on the live site while you watch. You see each one start and finish.
            </p>
            <ol className="mt-12 grid gap-px overflow-hidden rounded-2xl border border-border bg-border sm:grid-cols-2 lg:grid-cols-4">
              {STEPS.map((step, i) => (
                <li key={step.title} className="bg-surface p-6">
                  <span className="font-mono text-xs text-faint">0{i + 1}</span>
                  <h3 className="mt-6 font-medium">{step.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-muted">{step.body}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section id="report" className="scroll-mt-16">
          <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6 sm:py-24">
            <h2 className="max-w-xl text-3xl font-semibold tracking-[-0.025em] text-balance sm:text-4xl">
              A report you can check line by line
            </h2>
            <p className="mt-3 max-w-xl text-muted">
              Nothing is estimated. Where we measured something, the report says how, and points to where you can confirm it.
              This is a real report, for example.com.
            </p>
            <figure className="mx-auto mt-12 max-w-[340px] overflow-hidden rounded-[40px] border border-border-strong bg-surface p-2 shadow-card sm:hidden">
              <Shot
                name="report-phone"
                alt="A Glass Box report for example.com on a phone: broken links, lab speed score, Google visibility and HTTPS at a glance"
                width={390}
                height={844}
                sizes="340px"
                className="overflow-hidden rounded-[32px] border border-border"
              />
            </figure>
            <figure className="mt-12 hidden overflow-hidden rounded-2xl border border-border bg-subtle p-3 shadow-card sm:block">
              <Shot
                name="report"
                alt="A Glass Box report for example.com: summary of links, speed and search checks, with phone screenshots"
                width={1280}
                height={900}
                sizes="(min-width: 1152px) 1100px, 100vw"
                className="overflow-hidden rounded-xl border border-border"
              />
            </figure>
            <ul className="mt-12 grid gap-10 sm:grid-cols-3">
              {PROMISES.map((p) => (
                <li key={p.title} className="border-t border-border pt-5">
                  <h3 className="font-medium">{p.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-muted">{p.body}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>
      </main>

      <SiteFooter />
    </>
  );
}
