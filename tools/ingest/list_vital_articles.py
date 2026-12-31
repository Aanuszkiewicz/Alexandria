#!/usr/bin/env python3
"""
List Wikipedia's Vital Articles (levels 1-4, ~10,000 articles) with their level and topic.

The Vital Articles library is these articles, each indexed in full. Only the list comes from
the MediaWiki API (a few hundred small requests); the article text comes from Wikimedia's
Structured Wikipedia dataset via `structured_wikipedia.py`.

Membership comes from the per-level, per-topic tracking categories on each article's talk page
("Category:Wikipedia level-N vital articles in <Topic>").

Output: JSON Lines, one article per line: {"article_title", "level", "topic"}

Usage:
    python3 tools/ingest/list_vital_articles.py data/ingest/vital_articles.list.jsonl [--max-level 4]
Then:
    python3 tools/ingest/structured_wikipedia.py data/ingest/structured-wikipedia \
        data/ingest/vital_chunks.jsonl --only data/ingest/vital_articles.list.jsonl --deep \
        --articles-out data/ingest/vital_articles.jsonl
"""

import json
import sys
import time
import urllib.parse
import urllib.error
import urllib.request
from typing import Dict, Iterator, List

API = "https://en.wikipedia.org/w/api.php"
# Wikimedia asks automated clients for a descriptive User-Agent.
USER_AGENT = "AlexandriaCorpusBuilder/0.1 (offline research app; corpus build script)"
PAUSE_SECONDS = 1.0


def api(params: Dict[str, str]) -> dict:
    params = {**params, "format": "json", "formatversion": "2", "maxlag": "5"}
    body = urllib.parse.urlencode(params).encode()
    for attempt in range(8):
        req = urllib.request.Request(API, data=body, headers={"User-Agent": USER_AGENT})
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                data = json.load(r)
        except urllib.error.HTTPError as e:
            # 429/503: rate limited. Honour Retry-After, else back off from 10 s up to 5 min.
            retry_after = e.headers.get("Retry-After", "")
            wait = int(retry_after) if retry_after.isdigit() else min(300, 10 * 2 ** attempt)
            print(f"  HTTP {e.code}; waiting {wait}s", file=sys.stderr)
            time.sleep(wait)
            continue
        except Exception as e:  # network hiccup
            wait = min(300, 5 * 2 ** attempt)
            print(f"  request failed ({e}); retrying in {wait}s", file=sys.stderr)
            time.sleep(wait)
            continue
        if data.get("error", {}).get("code") == "maxlag":
            time.sleep(5)
            continue
        if "error" in data:
            raise RuntimeError(data["error"])
        return data
    raise RuntimeError("API unreachable after retries")


def continued(params: Dict[str, str]) -> Iterator[dict]:
    cont: Dict[str, str] = {}
    while True:
        data = api({**params, **cont})
        yield data
        if "continue" not in data:
            return
        cont = data["continue"]
        time.sleep(PAUSE_SECONDS)


def topic_categories(level: int) -> List[str]:
    cats = []
    for data in continued({
        "action": "query", "list": "categorymembers", "cmlimit": "500", "cmtype": "subcat",
        "cmtitle": f"Category:Wikipedia level-{level} vital articles by topic",
    }):
        cats += [c["title"] for c in data["query"]["categorymembers"]]
    return cats


def vital_articles(max_level: int) -> Dict[str, dict]:
    """title -> {level, topic}; the highest (lowest-numbered) level wins."""
    found: Dict[str, dict] = {}
    for level in range(1, max_level + 1):
        for cat in topic_categories(level):
            topic = cat.split(" vital articles in ", 1)[-1]
            for data in continued({
                "action": "query", "list": "categorymembers", "cmlimit": "500",
                "cmnamespace": "1", "cmtitle": cat,
            }):
                for m in data["query"]["categorymembers"]:
                    title = m["title"].removeprefix("Talk:")
                    found.setdefault(title, {"level": level, "topic": topic})
        print(f"  through level {level}: {len(found):,} articles", file=sys.stderr)
    return found


def main() -> None:
    import argparse
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("output", nargs="?", default="vital_articles.list.jsonl")
    ap.add_argument("--max-level", type=int, default=4, choices=[1, 2, 3, 4, 5])
    opts = ap.parse_args()

    print("Listing vital articles...", file=sys.stderr)
    articles = vital_articles(opts.max_level)
    with open(opts.output, "w", encoding="utf-8") as out:
        for title in sorted(articles):
            out.write(json.dumps({"article_title": title, **articles[title]}, ensure_ascii=False) + "\n")
    print(f"{len(articles):,} articles -> {opts.output}", file=sys.stderr)


if __name__ == "__main__":
    main()
