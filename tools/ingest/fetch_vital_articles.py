#!/usr/bin/env python3
"""
Fetch Wikipedia's Vital Articles (levels 1-4, ~10,000 articles) as raw wikitext.

This is the first, smaller Alexandria library: the articles Wikipedia editors rank as most
essential, each indexed in full (Stratum A). The full-dump build stays the last step.

Membership comes from the per-level, per-topic tracking categories on each article's talk page
("Category:Wikipedia level-N vital articles in <Topic>"); article text from the MediaWiki API,
50 pages per request, one request per second, backing off when rate limited.

Output: JSON Lines, one article per line:
    {"article_id", "article_title", "level", "topic", "revision_id", "text"}
Re-running resumes: articles already in the output file are skipped.

Usage:
    python3 tools/ingest/fetch_vital_articles.py [output.raw.jsonl] [--max-level 4]
Then:
    python3 tools/ingest/wikipedia_parser.py output.raw.jsonl chunks.jsonl --deep

Wikipedia text is CC BY-SA 4.0; the app must attribute it.
"""

import json
import os
import sys
import time
import urllib.parse
import urllib.error
import urllib.request
from typing import Dict, Iterator, List

API = "https://en.wikipedia.org/w/api.php"
# Wikimedia asks automated clients for a descriptive User-Agent.
USER_AGENT = "AlexandriaCorpusBuilder/0.1 (offline research app; corpus build script)"
PAGES_PER_REQUEST = 50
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


def fetch_texts(titles: List[str]) -> Iterator[dict]:
    data = api({
        "action": "query", "prop": "revisions", "rvprop": "ids|content", "rvslots": "main",
        "redirects": "1", "titles": "|".join(titles),
    })
    redirects = {r["to"]: r["from"] for r in data["query"].get("redirects", [])}
    normalized = {n["to"]: n["from"] for n in data["query"].get("normalized", [])}
    for page in data["query"]["pages"]:
        if page.get("missing") or page.get("ns") != 0 or not page.get("revisions"):
            continue
        rev = page["revisions"][0]
        requested = page["title"]
        requested = redirects.get(requested, requested)
        requested = normalized.get(requested, requested)
        yield {
            "article_id": page["pageid"],
            "article_title": page["title"],
            "requested_title": requested,
            "revision_id": rev["revid"],
            "text": rev["slots"]["main"]["content"],
        }


def main() -> None:
    import argparse
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("output", nargs="?", default="vital_articles.raw.jsonl")
    ap.add_argument("--max-level", type=int, default=4, choices=[1, 2, 3, 4, 5])
    opts = ap.parse_args()
    out_path, max_level = opts.output, opts.max_level

    done = set()
    if os.path.exists(out_path):
        with open(out_path, encoding="utf-8") as f:
            for line in f:
                if line.strip():
                    rec = json.loads(line)
                    done.add(rec.get("requested_title", rec["article_title"]))
                    done.add(rec["article_title"])
        print(f"Resuming: {len(done):,} titles already fetched", file=sys.stderr)

    print("Listing vital articles...", file=sys.stderr)
    articles = vital_articles(max_level)
    todo = sorted(t for t in articles if t not in done)
    print(f"Fetching {len(todo):,} articles...", file=sys.stderr)

    seen_ids = set()
    with open(out_path, "a", encoding="utf-8") as out:
        for i in range(0, len(todo), PAGES_PER_REQUEST):
            batch = todo[i:i + PAGES_PER_REQUEST]
            for rec in fetch_texts(batch):
                if rec["article_id"] in seen_ids:
                    continue
                seen_ids.add(rec["article_id"])
                meta = articles.get(rec["requested_title"]) or articles.get(rec["article_title"], {})
                rec["level"] = meta.get("level")
                rec["topic"] = meta.get("topic")
                out.write(json.dumps(rec, ensure_ascii=False) + "\n")
            out.flush()
            print(f"  {min(i + PAGES_PER_REQUEST, len(todo)):,}/{len(todo):,}", file=sys.stderr)
            time.sleep(PAUSE_SECONDS)
    print(f"Done -> {out_path}", file=sys.stderr)


if __name__ == "__main__":
    main()
