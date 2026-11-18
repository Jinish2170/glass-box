"""Which pages Standard and Deep scans visit after the homepage (DESIGN.md section 3). Rules, not the AI.

Candidates are the homepage's own links. Each is reduced to one address per page (no #fragment, no tracking
parameters, the homepage's own host so apex and www count once), and anything that isn't a page a customer reads
is dropped: files, logins, carts. What is left is ranked: pages a business lives on (contact, pricing, booking,
services, about) first, named by the page's own address or a short link text, then links a visitor can see, above
the fold, and linked more than once. A page inside a section ranks lower than the section (/services before
/services/agents), and the picks spread over the site's sections before taking a second page from any one.
"""

import re
from collections import Counter
from dataclasses import dataclass
from typing import Any
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

# First path segment -> how much that page matters to a small business.
KEY_PAGES: dict[str, int] = {}
for weight, words in (
    (100, "contact contact-us contacts get-in-touch enquire enquiry"),
    (90, "pricing prices plans rates book booking bookings reservations reserve appointments appointment menu menus "
     "order orders order-online onlineorders"),
    (80, "services service what-we-do solutions products product shop store collections"),
    (70, "about about-us our-story team who-we-are"),
    (60, "locations location find-us directions hours directions-hours"),
    (50, "portfolio work projects case-studies gallery clients"),
    (40, "faq faqs reviews testimonials"),
):
    KEY_PAGES.update(dict.fromkeys(words.split(), weight))

LOW_VALUE = {"privacy", "privacy-policy", "terms", "terms-of-service", "terms-and-conditions", "cookies",
             "cookie-policy", "legal", "imprint", "disclaimer", "sitemap"}  # fmt: skip
SKIP_SEGMENTS = {"login", "log-in", "signin", "sign-in", "logout", "log-out", "signout", "sign-out", "signup",
                 "sign-up", "register", "account", "my-account", "cart", "basket", "checkout", "wishlist", "admin",
                 "wp-admin", "wp-login.php", "feed"}  # fmt: skip
SKIP_EXTENSIONS = {"pdf", "jpg", "jpeg", "png", "gif", "webp", "avif", "svg", "ico", "zip", "rar", "gz", "doc",
                   "docx", "xls", "xlsx", "ppt", "pptx", "csv", "txt", "xml", "json", "rss", "mp3", "mp4", "mov",
                   "avi", "webm", "wav", "dmg", "exe", "apk"}  # fmt: skip
SAME_SECTION_PENALTY = 30  # per page already picked from the same first path segment
MAX_LABEL_WORDS = 4  # a longer link text is a card or a sentence, not a page name
TRACKING = re.compile(r"utm_\w*|gclid|gbraid|wbraid|fbclid|msclkid|mc_cid|mc_eid|_ga|_gl|igshid|ref|ref_src", re.I)


@dataclass(frozen=True)
class PageChoice:
    url: str
    label: str


def choose_pages(home_url: str, links: list[dict[str, Any]], limit: int) -> list[PageChoice]:
    """Up to `limit` pages of the homepage's own site, most useful first. `links` are the browser's link facts."""
    home_path = urlsplit(home_url).path.rstrip("/") or "/"
    scores: dict[str, int] = {}
    seen: dict[str, dict[str, Any]] = {}
    for link in links:
        url = normalise(link["href"], home_url)
        if url is None or urlsplit(url).path == home_path or _skipped(url):
            continue
        signals = seen.setdefault(
            url, {"text_weight": 0, "visible": False, "above_fold": False, "count": 0, "order": len(seen)}
        )
        signals["text_weight"] = max(signals["text_weight"], _text_weight(link.get("text") or ""))
        signals["visible"] |= bool(link.get("visible"))
        signals["above_fold"] |= bool(link.get("above_fold"))
        signals["count"] += 1
    for url, signals in seen.items():
        scores[url] = (
            max(_page_weight(url), signals["text_weight"])
            - 60 * any(s in LOW_VALUE for s in _segments(url))  # legal pages only fill the last slots
            + 20 * signals["visible"]
            + 15 * signals["above_fold"]
            + 5 * min(signals["count"], 3)
        )
    chosen: list[str] = []
    per_section: Counter[str] = Counter()
    left = sorted(seen, key=lambda url: seen[url]["order"])
    while left and len(chosen) < limit:
        best = max(left, key=lambda url: scores[url] - SAME_SECTION_PENALTY * per_section[_section(url)])
        left.remove(best)  # max keeps the first of equals, so ties go to the link that comes first on the page
        chosen.append(best)
        per_section[_section(best)] += 1
    return [PageChoice(url, label(url)) for url in chosen]


def normalise(href: str, home_url: str) -> str | None:
    """One address per page on the homepage's site, written with the homepage's host; None for anything else."""
    parts, home = urlsplit(href), urlsplit(home_url)
    if parts.scheme not in ("http", "https") or _site(parts.hostname) != _site(home.hostname):
        return None
    path = re.sub(r"/{2,}", "/", parts.path) or "/"
    if path != "/":
        path = path.rstrip("/")
    query = urlencode([(k, v) for k, v in parse_qsl(parts.query, keep_blank_values=True) if not TRACKING.fullmatch(k)])
    return urlunsplit((home.scheme, home.netloc, path, query, ""))


def label(url: str) -> str:
    """A short name for the page from its last path segment: "Contact", "Rag that works"."""
    segments = _segments(url)
    last = re.sub(r"\.\w+$", "", segments[-1]) if segments else ""
    words = re.sub(r"[-_+]+", " ", last).strip()
    return words[:1].upper() + words[1:] if words else url


def _page_weight(url: str) -> int:
    segments = _segments(url)
    if not segments:
        return 0
    own = KEY_PAGES.get(segments[-1], 0)  # e.g. /directions-hours/contact-us is a contact page
    # Otherwise a page inside a section counts for less than the section: one service, one blog post.
    inside = max((KEY_PAGES.get(s, 0) for s in segments[:-1]), default=0) // 2 - 25 * (len(segments) - 1)
    return own if own else inside if len(segments) > 1 else 0


def _text_weight(text: str) -> int:
    words = re.findall(r"[a-z]+", text.lower())
    return max((KEY_PAGES.get(w, 0) for w in words), default=0) if len(words) <= MAX_LABEL_WORDS else 0


def _section(url: str) -> str:
    segments = _segments(url)
    return segments[0] if segments else ""


def _skipped(url: str) -> bool:
    segments = _segments(url)
    if any(segment in SKIP_SEGMENTS for segment in segments):
        return True
    return bool(segments) and segments[-1].rpartition(".")[2] in SKIP_EXTENSIONS and "." in segments[-1]


def _segments(url: str) -> list[str]:
    return [s.lower() for s in urlsplit(url).path.split("/") if s]


def _site(host: str | None) -> str:
    return (host or "").lower().removeprefix("www.")
