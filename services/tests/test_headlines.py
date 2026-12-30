"""4-3: 100 real headlines, labelled by reading them before the matching ran.

headlines.json holds headline, link and the tools a reader sees named in the headline.
A product name that plainly belongs to a tool counts as naming it (GPT-6.3 and Codex:
OpenAI; Sonnet and Opus: Claude). "AWS" in a headline names AWS, also beside one of its services.
"""

import json
from pathlib import Path

HEADLINES = json.loads(Path(__file__).with_name("headlines.json").read_text(encoding="utf-8"))


def test_the_file_holds_what_the_criterion_asks_for(known_tools):
    ids = {tool.id for tool in known_tools}
    assert len(HEADLINES) == 100
    assert len({row["headline"] for row in HEADLINES}) == 100
    assert sum(1 for row in HEADLINES if row["tools"]) >= 50
    for row in HEADLINES:
        assert set(row) == {"headline", "link", "tools"}
        assert set(row["tools"]) <= ids
        assert row["link"].startswith("https://")


def test_at_least_90_headlines_get_exactly_the_right_tools(conn, put, match):
    for row in HEADLINES:
        put("a", row["headline"])  # only the headline: no snippet, no other text
    match()
    found = {
        row["headline"]: row["tools"]
        for row in conn.execute("SELECT headline, tools FROM items WHERE pending_since IS NULL")
    }
    assert len(found) == 100
    misses = [
        f"expected {row['tools']}, got {sorted(found[row['headline']])}: {row['headline']}"
        for row in HEADLINES
        if sorted(found[row["headline"]]) != row["tools"]
    ]
    right = 100 - len(misses)
    print(f"\n{right} of 100 right. Misses:\n" + "\n".join(misses))
    assert right >= 90, "\n".join(misses)
