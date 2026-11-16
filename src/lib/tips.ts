// Tips shown while a scan runs, grouped by what the scan is doing at that moment.
// Project rule: no made-up statistics. A number appears only when it is an established standard and the tip names its source.
import type { TipTopic } from "./scan-steps";

export interface Tip {
  id: string;
  topic: TipTopic;
  title: string;
  body: string;
}

export const TOPIC_LABELS: Record<TipTopic, string> = {
  visit: "First impressions",
  links: "Links and trust",
  seo: "Search",
  speed: "Speed",
  review: "Turning visitors into customers",
};

export const TIPS: readonly Tip[] = [
  // First impressions, shown while we find and open the site.
  {
    id: "visit-what-you-do",
    topic: "visit",
    title: "Say what you do in the first line",
    body: "Read your top headline out loud. If it could sit on any company's site, rewrite it to name what you sell and who it's for.",
  },
  {
    id: "visit-mobile-first",
    topic: "visit",
    title: "Google reads the phone version of your site",
    body: "Google Search Central says it uses the mobile version of a page for indexing and ranking. Anything missing on phones may be missed by Google too.",
  },
  {
    id: "visit-own-phone",
    topic: "visit",
    title: "Test on your own phone, on mobile data",
    body: "Turn off Wi-Fi and try to do the one thing you want customers to do. Note every moment you had to pinch, zoom or wait.",
  },
  {
    id: "visit-one-button",
    topic: "visit",
    title: "Give the first screen one main button",
    body: "Pick the action that matters most, such as book, call, order or get a quote, and make it the most visible thing before anyone scrolls.",
  },
  {
    id: "visit-popups",
    topic: "visit",
    title: "Let people see the page before the pop-up",
    body: "Google's search guidance warns that pop-ups covering the main content on phones can hurt how a page ranks. Delay them, or use a small banner.",
  },
  {
    id: "visit-real-photos",
    topic: "visit",
    title: "Swap one stock photo for a real one",
    body: "A photo of your actual premises, product or team shows there's a real business behind the site. Stock photos can't do that, however polished.",
  },
  {
    id: "visit-slim-header",
    topic: "visit",
    title: "Keep the header slim on phones",
    body: "A tall header with a big logo can push your headline and button off the first screen. Your offer deserves that space more than your logo.",
  },
  {
    id: "visit-contrast",
    topic: "visit",
    title: "Pale gray text is hard to read",
    body: "The W3C's accessibility standard (WCAG) asks for a contrast ratio of at least 4.5 to 1 for normal text. Light gray on white often fails it, and sunlight on a phone screen makes it worse.",
  },
  {
    id: "visit-tap-size",
    topic: "visit",
    title: "Make buttons easy to hit with a thumb",
    body: "WCAG 2.2 sets 24 by 24 pixels as the bare minimum for tap targets, and Apple's design guidelines suggest 44 by 44 points. Bigger, well-spaced buttons get mis-tapped less.",
  },
  {
    id: "visit-hours",
    topic: "visit",
    title: "Put your hours and area on the homepage",
    body: "If customers visit you or you travel to them, show opening hours and where you work without a click. It answers their first question.",
  },
  {
    id: "visit-autoplay",
    topic: "visit",
    title: "Start videos muted",
    body: "Browsers often block videos that try to play with sound, so yours may not start at all. Set background videos to muted and let visitors turn sound on.",
  },
  {
    id: "visit-cookie-banner",
    topic: "visit",
    title: "Make \"Reject\" as easy as \"Accept\"",
    body: "Keep the consent banner small so your headline stays visible, and give it a clear reject button. Privacy regulators such as the UK's ICO and France's CNIL have objected to banners without one.",
  },
  {
    id: "visit-menu-words",
    topic: "visit",
    title: "Name menu items in your customers' words",
    body: "\"Prices\" beats \"Solutions\". \"Book a table\" beats \"Experience\". People scan menus for the word already in their head.",
  },

  // Links and trust, shown while we check every link.
  {
    id: "links-error-pages",
    topic: "links",
    title: "A dead link says nobody is looking after the site",
    body: "Re-check your links after every redesign and whenever you remove a page or change a booking or payment provider.",
  },
  {
    id: "links-test-form",
    topic: "links",
    title: "Send yourself a message through your form",
    body: "Do it every month. Forms break silently, and replies can land in spam or go to an old address nobody reads.",
  },
  {
    id: "links-redirect-old",
    topic: "links",
    title: "Redirect old pages instead of deleting them",
    body: "When you rename or remove a page, send its old address to the closest replacement with a permanent (301) redirect, so bookmarks and search results keep working.",
  },
  {
    id: "links-social",
    topic: "links",
    title: "Only link social profiles you keep up",
    body: "An icon that opens a page last updated years ago makes the business look closed. Link the profiles you post on; drop the rest.",
  },
  {
    id: "links-tap-contact",
    topic: "links",
    title: "Make your phone number tappable",
    body: "Turn your number and email into phone and email links (tel: and mailto:), so someone on a phone can reach you in one tap instead of copying digits.",
  },
  {
    id: "links-who",
    topic: "links",
    title: "Show who's behind the business",
    body: "A short About section with real names and faces answers the question every new customer has: who am I dealing with?",
  },
  {
    id: "links-footer-year",
    topic: "links",
    title: "Check the year in your footer",
    body: "A copyright line from years ago makes people wonder if you're still in business. Most site builders can fill in the current year for you.",
  },
  {
    id: "links-reviews-source",
    topic: "links",
    title: "Link reviews to where they were written",
    body: "Link each quote on your site to its source, such as Google or Trustpilot. A review anyone can check carries more weight than one only you show.",
  },
  {
    id: "links-https",
    topic: "links",
    title: "No padlock means a warning",
    body: "Chrome marks pages without HTTPS as \"Not secure\" right next to the address. Certificates are free from Let's Encrypt, and most hosts set them up for you.",
  },
  {
    id: "links-cert-expiry",
    topic: "links",
    title: "Make sure your certificate renews itself",
    body: "Security certificates now last only months, so renewal has to be automatic. Ask your host to confirm it is, and who gets alerted if it fails.",
  },
  {
    id: "links-own-domain",
    topic: "links",
    title: "Use an email address at your own domain",
    body: "hello@yourbusiness.com looks more established than a free webmail address, and it stays yours if you change email providers.",
  },
  {
    id: "links-policies",
    topic: "links",
    title: "Keep policies one tap away",
    body: "Shipping, returns, privacy and terms answer the questions people have right before they buy. Link them in the footer of every page.",
  },
  {
    id: "links-partner-pages",
    topic: "links",
    title: "Test the button that leaves your site",
    body: "If \"Book\" or \"Buy\" hands off to another service, click it every month. When their page changes, your button can break without you knowing.",
  },

  // Search, shown while we read what search engines see.
  {
    id: "seo-title",
    topic: "seo",
    title: "Write a real title for every page",
    body: "The page title is usually the clickable headline in Google results. Lead with what the page offers and add your name, rather than \"Home\".",
  },
  {
    id: "seo-description",
    topic: "seo",
    title: "Write the snippet you want people to read",
    body: "Google may show your meta description under your title. One or two plain sentences on what the visitor gets beats a list of keywords.",
  },
  {
    id: "seo-h1",
    topic: "seo",
    title: "Give each page a clear main heading",
    body: "Make the biggest heading say what the page is about, such as \"Emergency plumbing in Denver\", not \"Welcome\". Search engines and screen readers both rely on headings.",
  },
  {
    id: "seo-sitemap",
    topic: "seo",
    title: "Tell Google where your sitemap is",
    body: "A sitemap lists the pages you want found, and most site builders make one for you. Check yours opens at yourdomain.com/sitemap.xml and lists your real pages.",
  },
  {
    id: "seo-robots",
    topic: "seo",
    title: "One line in robots.txt can hide everything",
    body: "\"Disallow: /\" tells search engines to skip your whole site. Open yourdomain.com/robots.txt and check that line isn't there.",
  },
  {
    id: "seo-noindex",
    topic: "seo",
    title: "Look for a forgotten noindex",
    body: "Builders switch on \"hide from search engines\" while a site is under construction. Make sure that setting was turned off when you went live.",
  },
  {
    id: "seo-alt",
    topic: "seo",
    title: "Describe images in plain words",
    body: "Alt text tells search engines and screen readers what a picture shows. \"Seared scallops with pea purée\" helps; \"IMG_2041\" doesn't.",
  },
  {
    id: "seo-local-schema",
    topic: "seo",
    title: "Hand Google your details in its own format",
    body: "Ask whoever built your site to add \"LocalBusiness\" markup from schema.org. It states your address, hours and phone in a form search engines read without guessing.",
  },
  {
    id: "seo-share-preview",
    topic: "seo",
    title: "Check how your link looks when shared",
    body: "Paste your address into a chat app. If it shows no picture or the wrong title, set a share image and title (Open Graph) in your site builder.",
  },
  {
    id: "seo-business-profile",
    topic: "seo",
    title: "Your Google Business Profile is a second homepage",
    body: "For local searches it often appears before your site does. Keep its hours, photos and categories current, and link it to your website.",
  },
  {
    id: "seo-customer-words",
    topic: "seo",
    title: "Use the words customers type",
    body: "Search for your service the way a customer would, then compare. If they type \"emergency plumber\", the page should say \"emergency plumber\", not \"rapid-response solutions\".",
  },
  {
    id: "seo-page-per-service",
    topic: "seo",
    title: "Give each service its own page",
    body: "A page per service or product can match the searches for that one thing, with a title and description written just for it.",
  },
  {
    id: "seo-search-console",
    topic: "seo",
    title: "Set up Google Search Console",
    body: "It's free and shows which searches bring people to your site, which pages Google has indexed and what problems it found.",
  },
  {
    id: "seo-ai-crawlers",
    topic: "seo",
    title: "Decide whether AI assistants may read your site",
    body: "robots.txt can allow or block AI crawlers separately from Google. OpenAI, for example, uses GPTBot for training and OAI-SearchBot for ChatGPT search. Choose deliberately.",
  },

  // Speed, shown during the speed test, which is the longest step.
  {
    id: "speed-lcp",
    topic: "speed",
    title: "Google's bar for a fast page",
    body: "Google's Core Web Vitals (web.dev) rate loading as good when the main content appears within 2.5 seconds, for at least three in four visits.",
  },
  {
    id: "speed-resize-photos",
    topic: "speed",
    title: "Resize photos before you upload them",
    body: "A photo straight off a phone or camera is far larger than any screen needs. Export it at the width it's shown, as WebP or AVIF if your site allows.",
  },
  {
    id: "speed-lab-vs-real",
    topic: "speed",
    title: "A lab test is one visit, not your visitors",
    body: "A lab test loads the page once on a set phone and network. Chrome's real-visitor data shows what your audience actually gets; trust it when you have it.",
  },
  {
    id: "speed-third-party",
    topic: "speed",
    title: "Audit your add-ons",
    body: "Chat widgets, heatmaps, extra analytics and social feeds each add code every phone must download and run. Remove the ones nobody has opened in months.",
  },
  {
    id: "speed-cls",
    topic: "speed",
    title: "Stop the page jumping while it loads",
    body: "When text shifts, people tap the wrong thing. Google's web.dev counts a layout shift score of 0.1 or less as good. Giving images and ads fixed sizes helps most.",
  },
  {
    id: "speed-inp",
    topic: "speed",
    title: "React to taps straight away",
    body: "Google's web.dev counts a page as responsive when it reacts to taps within 200 milliseconds. Heavy scripts, often from add-ons and widgets, are what slow it down.",
  },
  {
    id: "speed-fonts",
    topic: "speed",
    title: "Fewer font weights, faster page",
    body: "Every weight and style of a web font is a separate download. A regular and a bold of one family covers most sites.",
  },
  {
    id: "speed-lazy",
    topic: "speed",
    title: "Load lower images later, never the top one",
    body: "Images below the first screen can wait until visitors scroll (lazy loading). Never lazy-load the main image at the top: that makes the first screen slower.",
  },
  {
    id: "speed-video-hero",
    topic: "speed",
    title: "Background videos are heavy",
    body: "A full-screen video behind your headline is often the biggest file on the page. On phones, a still image can make the same impression.",
  },
  {
    id: "speed-hosting",
    topic: "speed",
    title: "A slow server makes everything wait",
    body: "Before a single image loads, the server has to answer. If it's slow, no amount of image tuning will fix it; ask your host or upgrade the plan.",
  },
  {
    id: "speed-cdn",
    topic: "speed",
    title: "Serve files from near your visitors",
    body: "A content delivery network keeps copies of your files in many places, so distant visitors don't wait on a round trip to one server. Many hosts include one.",
  },
  {
    id: "speed-retest",
    topic: "speed",
    title: "Re-test after every addition",
    body: "Sites slow down a plugin and a photo at a time. Run a speed test whenever you add something, not once a year.",
  },
  {
    id: "speed-redirects",
    topic: "speed",
    title: "Update your own links after a redirect",
    body: "Redirects keep old addresses working, but each one adds a delay. Point your own menus and buttons straight at the final address, https and www included.",
  },

  // Turning visitors into customers, shown while the page is reviewed and the report is written.
  {
    id: "review-prices",
    topic: "review",
    title: "Show a price, or at least where prices start",
    body: "Without any idea of cost, visitors have to contact you just to learn if you're an option. A \"from\" price or a range answers it.",
  },
  {
    id: "review-phone-questions",
    topic: "review",
    title: "Answer the questions you get on the phone",
    body: "Write down the three things customers ask you most and answer each one on the site, near the place they'd decide.",
  },
  {
    id: "review-short-forms",
    topic: "review",
    title: "Cut your form to what you need to reply",
    body: "Every extra field is one more thing to type on a phone keyboard. Name, contact and one question is often enough to start.",
  },
  {
    id: "review-what-next",
    topic: "review",
    title: "Say what happens after they press the button",
    body: "\"We reply within one business day\" or \"You'll get a confirmation email\" next to a form removes the doubt that stops people sending it.",
  },
  {
    id: "review-you-not-us",
    topic: "review",
    title: "Write to the reader, not about yourself",
    body: "Start with the customer's problem and use \"you\". Save your history and values for the About page, where the people who want them will look.",
  },
  {
    id: "review-specific",
    topic: "review",
    title: "Specific beats impressive",
    body: "\"Same-day water heater repair across Denver\" tells a visitor more than \"Excellence in home solutions\". Name the job, the speed and the place.",
  },
  {
    id: "review-maps-link",
    topic: "review",
    title: "Make your address open in maps",
    body: "Link your address to Google or Apple Maps, so a visitor on a phone gets directions in one tap instead of retyping it.",
  },
  {
    id: "review-repeat-cta",
    topic: "review",
    title: "Repeat your main button down the page",
    body: "Someone convinced halfway down shouldn't have to scroll back to the top. Add the button again after each main section.",
  },
  {
    id: "review-proof-near-claim",
    topic: "review",
    title: "Put proof next to the claim",
    body: "If you say \"trusted by local families\", show a review right there. A claim with nothing beside it reads as marketing.",
  },
  {
    id: "review-no-dead-ends",
    topic: "review",
    title: "End every page with a next step",
    body: "Finish each page with one clear action: book, call, buy, or a link to the next useful page. Don't leave visitors to find their own way.",
  },
  {
    id: "review-guarantees",
    topic: "review",
    title: "Mention guarantees where people hesitate",
    body: "Free returns, no-obligation quotes, easy cancellation: if you offer them, say so beside the button, not only on a policy page.",
  },
  {
    id: "review-service-area",
    topic: "review",
    title: "Give each town you serve a real mention",
    body: "If you cover several towns, name them in your text. Where you have real work to show, give the main ones their own page with local jobs or reviews.",
  },
  {
    id: "review-homepage-newcomers",
    topic: "review",
    title: "Move news and awards down the homepage",
    body: "Latest news, awards and blog posts mean little to a first-time visitor. Put them below what you do, who it's for and how to start.",
  },
  {
    id: "review-two-ways",
    topic: "review",
    title: "Offer two ways to get in touch",
    body: "Some people want to call; others would rather type. A phone number plus a short form or email address covers both.",
  },
];
