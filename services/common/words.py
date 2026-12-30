"""The words and numbers of a headline, and how similar two headlines are (rule 14)."""

import re

MIN_SHARED_WORDS = 4
MIN_SHARE = 0.6
FILLER = frozenset(
    "a an and are as at be been by for from has have in into is it its of on or over "
    "now than that the their this to was were will with".split()
)
# Words that headlines use for the same thing: a security hole.
SAME = {
    "bug": "flaw",
    "hole": "flaw",
    "vulnerability": "flaw",
    "bugs": "flaws",
    "holes": "flaws",
    "vulnerabilities": "flaws",
}
CVE = re.compile(r"cve-([0-9]{4})-([0-9]{4,})")
WORD = re.compile(r"[0-9]+(?:\.[0-9]+)+|[^\W_]+")
NUMBER = re.compile(r"[0-9]+(?:\.[0-9]+)*")


def words(headline: str) -> list[str]:
    """The headline without case, punctuation and filler words, the words of SAME as one."""
    text = headline.casefold().replace("’", "").replace("'", "")
    text = CVE.sub(r" cve\1x\2 ", text)  # a CVE number is one word
    return sorted({SAME.get(word, word) for word in WORD.findall(text)} - FILLER)


def numbers(headline: str) -> list[str]:
    """The numbers in a headline, without those of CVEs."""
    text = CVE.sub(" ", headline.casefold())
    text = re.sub(r"(?<=[0-9]),(?=[0-9]{3})", "", text)
    return sorted(set(NUMBER.findall(text)))


def similarity(a: list[str], b: list[str]) -> float:
    """The share of common words, or 0 if the two headlines are not similar enough."""
    shared = len(set(a) & set(b))
    if shared < MIN_SHARED_WORDS:
        return 0.0
    share = shared / len(set(a) | set(b))
    return share if share >= MIN_SHARE else 0.0
