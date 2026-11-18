"""Which pages Standard and Deep scans visit: pure rules over the homepage's links."""

import pytest

from app.modes import MODE_LIMITS, ScanMode
from app.pages import PageChoice, choose_pages, label, normalise

HOME = "https://www.rosa.example/"


def link(href, visible=True, above_fold=False):
    return {"text": "", "href": href, "visible": visible, "above_fold": above_fold}


def urls(choices):
    return [c.url for c in choices]


def test_one_address_per_page_on_the_homepage_host():
    assert normalise("https://rosa.example/menu/?utm_source=x&size=2&gclid=1#top", HOME) == "https://www.rosa.example/menu?size=2"
    assert normalise("http://WWW.Rosa.example//about//", HOME) == "https://www.rosa.example/about"
    assert normalise("https://shop.rosa.example/", HOME) is None  # another site, even on a subdomain
    assert normalise("https://other.example/menu", HOME) is None
    assert normalise("mailto:hi@rosa.example", HOME) is None
    links = [link("https://rosa.example/menu#lunch"), link("https://www.rosa.example/menu/"), link("https://rosa.example/menu?fbclid=9")]
    assert urls(choose_pages(HOME, links, 5)) == ["https://www.rosa.example/menu"]


def test_files_logins_carts_and_the_homepage_itself_are_skipped():
    hrefs = [
        "https://rosa.example/", "https://rosa.example/?lang=fr", "https://rosa.example/#about",
        "https://rosa.example/menu.pdf", "https://rosa.example/img/front.JPG", "https://rosa.example/login",
        "https://rosa.example/account/orders", "https://rosa.example/cart", "https://rosa.example/checkout/step-1",
        "https://rosa.example/wp-admin/", "https://rosa.example/feed", "tel:+15550100",
        "https://rosa.example/about",
    ]  # fmt: skip
    assert urls(choose_pages(HOME, [link(h) for h in hrefs], 14)) == ["https://www.rosa.example/about"]


def test_business_pages_rank_before_other_links_and_sub_pages():
    links = [
        link("https://rosa.example/blog", above_fold=True),
        link("https://rosa.example/services/catering", above_fold=True),
        link("https://rosa.example/privacy"),
        link("https://rosa.example/careers"),
        link("https://rosa.example/about", visible=False),
        link("https://rosa.example/services"),
        link("https://rosa.example/contact"),
    ]
    assert urls(choose_pages(HOME, links, 14)) == [
        "https://www.rosa.example/contact",
        "https://www.rosa.example/services",
        "https://www.rosa.example/about",  # a business page, even when its link is hidden in a menu
        "https://www.rosa.example/blog",  # visible and above the fold beats a plain visible link
        "https://www.rosa.example/services/catering",  # inside a business section that already has a page
        "https://www.rosa.example/careers",
        "https://www.rosa.example/privacy",  # legal pages fill the last slots only
    ]


def test_nested_pages_count_by_their_own_name_or_a_short_link_text_and_sections_are_spread():
    links = [
        {"text": "Pizza Schedule", "href": "https://rosa.example/pizza/pizza-schedule/", "visible": True},
        {"text": "About Our Pizza", "href": "https://rosa.example/pizza/about-our-pizza/", "visible": True},
        {"text": "The Bakery", "href": "https://rosa.example/bakery/the-bakery/", "visible": True},
        {"text": "Purchase a Gift Card", "href": "https://rosa.example/onlineorders/", "visible": False},
        {"text": "Hours/Contact", "href": "https://rosa.example/directions-hours/contact-us/", "visible": False},
        {"text": "Wood-fired pizza and our catering menu for every event", "href": "https://rosa.example/news"},
    ]
    assert urls(choose_pages(HOME, links, 4)) == [
        "https://www.rosa.example/directions-hours/contact-us",  # its own name says contact
        "https://www.rosa.example/pizza/about-our-pizza",  # its short link text says about
        "https://www.rosa.example/onlineorders",  # online ordering is a business page
        "https://www.rosa.example/bakery/the-bakery",  # a new section before a second pizza page
    ]  # the long card text mentions a menu but does not name the page


def test_visible_above_the_fold_and_repeated_links_win_ties_then_page_order():
    links = [
        link("https://rosa.example/gift-cards", visible=False),
        link("https://rosa.example/events", visible=False),
        link("https://rosa.example/team-building", visible=False),
        link("https://rosa.example/events", visible=False),
        link("https://rosa.example/jobs", above_fold=True),
    ]
    assert urls(choose_pages(HOME, links, 14)) == [
        "https://www.rosa.example/jobs",
        "https://www.rosa.example/events",
        "https://www.rosa.example/gift-cards",
        "https://www.rosa.example/team-building",
    ]


@pytest.mark.parametrize(("mode", "extra_pages"), [(ScanMode.QUICK, 0), (ScanMode.STANDARD, 4), (ScanMode.DEEP, 14)])
def test_each_tier_visits_at_most_its_page_cap(mode, extra_pages):
    links = [link(f"https://rosa.example/page-{n}") for n in range(40)]
    assert len(choose_pages(HOME, links, MODE_LIMITS[mode].max_pages - 1)) == extra_pages


def test_pages_are_named_for_the_progress_view():
    assert label("https://rosa.example/contact-us") == "Contact us"
    assert label("https://rosa.example/blog/rag_that-works.html") == "Rag that works"
    assert choose_pages(HOME, [link("https://rosa.example/Menu")], 1) == [PageChoice("https://www.rosa.example/Menu", "Menu")]
