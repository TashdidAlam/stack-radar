"""Rules against noise: adverts, and which community posts are popular."""

import re
from urllib.parse import urlsplit

# An event or an announced advert. A warning about a webinar tool is not one.
ADVERT_HEADLINE = re.compile(
    r"^\W{0,3}(webinar|webcast|virtual event|virtual summit|on-demand|sponsored|advertorial)\b"
    r"|\[(webinar|virtual event|sponsored)[^\]]*\]",
    re.IGNORECASE,
)
# Shopping offers, which news about a fraud with coupons is not.
OFFER = re.compile(
    r"\b(promo|coupon|discount) codes?\b|\bcoupons?:|(\$\d+|\b\d{1,2}%) off\b", re.IGNORECASE
)
FRAUD = re.compile(r"\b(scam|phishing|fraud|hack|steal|attack|malware|fake)", re.IGNORECASE)
ADVERT_PATH = re.compile(
    r"/(sponsored|webinars?|virtual-events?|advertorial)([-/]|$)"
    r"|/sponsored-|/events/(virtual-event|webinar)",
    re.IGNORECASE,
)
ADVERT_SNIPPET = re.compile(
    r"^\W{0,3}(sponsored|partner content|advertorial|paid post)\b", re.IGNORECASE
)

# A community post shows up from this many points, or if it names one of the reader's tools.
POPULAR = {"hackernews": 100, "lobsters": 25}


def is_advert(headline: str, url: str, snippet: str, names_cve: bool) -> bool:
    """Rule 1 against noise. An item that names a CVE is never taken for an advert."""
    if names_cve:
        return False
    try:
        path = urlsplit(url).path
    except ValueError:
        path = ""
    return bool(
        ADVERT_HEADLINE.search(headline)
        or (OFFER.search(headline) and not FRAUD.search(headline))
        or ADVERT_PATH.search(path)
        or ADVERT_SNIPPET.search(snippet)
    )
