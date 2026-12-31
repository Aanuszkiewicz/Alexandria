#!/usr/bin/env python3
"""
Turn Wikimedia's Structured Wikipedia dataset into passage chunks for `ingest_corpus`.

The dataset (https://huggingface.co/datasets/wikimedia/structured-wikipedia) is the official
pre-parsed English Wikipedia: every article in 86 Parquet files (~37 GB), split into sections,
paragraphs and lists, with the revision each row was taken from. It replaces fetching wikitext
from the MediaWiki API or parsing XML dumps.

Download it once (resumable):
    pip install -U huggingface_hub pyarrow
    hf download wikimedia/structured-wikipedia --repo-type dataset \
        --include "enwiki/data/*" --local-dir data/ingest/structured-wikipedia

Then:
    # Vital Articles library: only the listed articles, each in full
    python3 tools/ingest/structured_wikipedia.py data/ingest/structured-wikipedia \
        data/ingest/vital_chunks.jsonl --only data/ingest/vital_articles.list.jsonl --deep \
        --articles-out data/ingest/vital_articles.jsonl

    # Every article: lead section only, or --deep for full text
    python3 tools/ingest/structured_wikipedia.py data/ingest/structured-wikipedia chunks.jsonl \
        --articles-out articles.jsonl

    # Listed articles in full, every other article by its lead section
    ... --deep-list top_articles.list.jsonl

A list file is JSON Lines with `article_title` (and optionally `article_id`, `level`, `topic`), as
written by `list_vital_articles.py`. `--articles-out` writes one line per article included
(id, title, revision, level, topic), which `package_library --raw` turns into attribution.tsv.
Its modification time is set to the newest edit in the data, i.e. when the snapshot was taken,
which `package_library` reports as the date the text was retrieved.

Passages use the same schema, chunk ids, section paths and windowing as `wikipedia_parser.py`.
The text is CC BY-SA 4.0; the library must attribute it.
"""

import argparse
import json
import os
import re
import sys
import time
from datetime import timezone
from typing import Dict, Iterator, List, Optional, Tuple

try:
    import pyarrow.parquet as pq
except ImportError:
    sys.exit("Needs pyarrow: pip install -U pyarrow")

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from wikipedia_parser import CHUNK_ID_STRIDE, SKIP_SECTIONS, sliding_window_chunk  # noqa: E402

LEAD = "Lead Section"
COLUMNS = ["identifier", "name", "abstract", "sections", "version", "date_modified"]


def shard_paths(inputs: List[str]) -> List[str]:
    paths = []
    for p in inputs:
        if os.path.isdir(p):
            for root, _, files in os.walk(p):
                paths += [os.path.join(root, f) for f in files if f.endswith(".parquet")]
        else:
            paths.append(p)
    # enwiki_namespace_0_<n>.parquet: numeric order, so progress reads naturally.
    def key(path: str) -> Tuple[int, str]:
        stem = os.path.basename(path).rsplit(".", 1)[0]
        tail = stem.rsplit("_", 1)[-1]
        return (int(tail) if tail.isdigit() else 1 << 30, path)
    return sorted(set(paths), key=key)


def read_list(path: str) -> Tuple[Dict[str, dict], Dict[int, dict]]:
    by_title: Dict[str, dict] = {}
    by_id: Dict[int, dict] = {}
    with open(path, encoding="utf-8") as f:
        for line in f:
            if not line.strip():
                continue
            rec = json.loads(line)
            if rec.get("article_id") is not None:
                by_id[int(rec["article_id"])] = rec
            if rec.get("article_title"):
                by_title[rec["article_title"]] = rec
    return by_title, by_id


class Listing:
    """Articles named in a list file, matched by page id or exact title."""

    def __init__(self, path: str):
        self.by_title, self.by_id = read_list(path)
        self.found = set()

    def match(self, article_id: int, title: str) -> Optional[dict]:
        rec = self.by_id.get(article_id) or self.by_title.get(title)
        if rec is not None:
            self.found.add(rec.get("article_title") or rec.get("article_id"))
        return rec

    def missing(self) -> List[str]:
        names = set(self.by_title) | {str(i) for i, r in self.by_id.items() if not r.get("article_title")}
        return sorted(str(n) for n in names - {str(f) for f in self.found})


# ---------------------------------------------------------------------------------------------
# Sections -> text
# ---------------------------------------------------------------------------------------------

# Text is joined from link and plain-text runs, which leaves a space before some punctuation
# ("Duchamp 's", "Paris , France").
_SPACE_BEFORE_RE = re.compile(r" +(['’]s\b|[,;:.!?)\]])")
_SPACE_AFTER_RE = re.compile(r"([(\[]) +")


def _value(node: dict) -> str:
    text = " ".join((node.get("value") or "").split())
    return _SPACE_AFTER_RE.sub(r"\1", _SPACE_BEFORE_RE.sub(r"\1", text))


def _list_lines(node: dict, out: List[str]) -> None:
    """Items of a list or definition list, one per line, nested lists flattened in order."""
    for part in node.get("has_parts") or []:
        if not isinstance(part, dict):
            continue
        text = _value(part)
        if text:
            out.append(text)
        if part.get("has_parts"):
            _list_lines(part, out)


def section_blocks(sections: list) -> Iterator[Tuple[str, str]]:
    """(section_path, text) for each section's own content, in reading order. Subsections are
    their own blocks, as in `wikipedia_parser.split_into_sections`. Tables, images and galleries
    are left out, as the wikitext parser leaves them out."""

    def walk(node: dict, path: List[str]) -> Iterator[Tuple[str, str]]:
        name = (node.get("name") or "").strip()
        here = [LEAD] if not path and name.lower() in ("abstract", "") else path + [name]
        blocks: List[str] = []
        children = []
        for part in node.get("has_parts") or []:
            if not isinstance(part, dict):
                continue
            kind = part.get("type")
            if kind == "section":
                children.append(part)
            elif kind == "paragraph":
                text = _value(part)
                if text:
                    blocks.append(text)
            elif kind in ("list", "ordered_list", "definition_list"):
                lines: List[str] = []
                _list_lines(part, lines)
                if lines:
                    blocks.append("\n".join(lines))
        if blocks:
            yield " > ".join(here), "\n\n".join(blocks)
        for child in children:
            yield from walk(child, here)

    for top in sections or []:
        if isinstance(top, dict) and top.get("type") == "section":
            yield from walk(top, [])


def skipped(path: str) -> bool:
    return any(part.strip().lower() in SKIP_SECTIONS for part in path.split(" > "))


def article_chunks(article_id: int, title: str, sections: list, abstract: str, deep: bool) -> List[dict]:
    chunks: List[dict] = []

    def add(path: str, text: str, stratum: int) -> None:
        chunks.append({
            "chunk_id": article_id * CHUNK_ID_STRIDE + len(chunks),
            "article_id": article_id,
            "article_title": title,
            "section_path": path,
            "stratum": stratum,
            "text": text,
        })

    if deep:
        for path, text in section_blocks(sections):
            if skipped(path) or len(text) < 40:
                continue
            for window in sliding_window_chunk(text):
                if len(window.strip()) < 30 or len(chunks) >= CHUNK_ID_STRIDE:
                    continue
                add(path, window, 0)
    else:
        lead = next((t for p, t in section_blocks(sections) if p == LEAD), "") or (abstract or "")
        paragraphs = [p.strip() for p in lead.split("\n\n") if len(p.strip()) > 30]
        text = "\n\n".join(paragraphs[:3]) if paragraphs else lead.strip()
        if len(text) >= 30:
            add(LEAD, text, 1)
    return chunks


# ---------------------------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------------------------

def latest_revisions(paths: List[str]) -> Dict[int, int]:
    """Page id -> newest revision id. The dataset holds a row for each revision captured while the
    snapshot was taken (an often-edited article can have several, some of them vandalism that was
    reverted minutes later), so only each article's newest revision is used."""
    latest: Dict[int, int] = {}
    for path in paths:
        table = pq.read_table(path, columns=["identifier", "version"])
        ids = table.column("identifier").to_pylist()
        revs = [v["identifier"] if v else 0 for v in table.column("version").to_pylist()]
        for i, r in zip(ids, revs):
            if r >= latest.get(i, -1):
                latest[i] = r
    return latest


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("input", nargs="+", help="dataset directory and/or .parquet files")
    ap.add_argument("output", help="chunks .jsonl")
    ap.add_argument("--only", metavar="LIST", help="include only the articles in this list")
    ap.add_argument("--deep", action="store_true", help="index every included article in full")
    ap.add_argument("--deep-list", metavar="LIST", help="index these articles in full, others by lead only")
    ap.add_argument("--articles-out", metavar="FILE", help="per-article id/title/revision for attribution")
    opts = ap.parse_args()

    paths = shard_paths(opts.input)
    if not paths:
        sys.exit("No .parquet files found")
    only = Listing(opts.only) if opts.only else None
    deep_list = Listing(opts.deep_list) if opts.deep_list else None

    print(f"Finding each article's newest revision in {len(paths)} file(s)...", file=sys.stderr)
    latest = latest_revisions(paths)

    t0 = time.time()
    n_articles = n_chunks = 0
    emitted = set()
    snapshot = None
    articles_out = open(opts.articles_out, "w", encoding="utf-8") if opts.articles_out else None
    with open(opts.output, "w", encoding="utf-8") as out:
        for k, path in enumerate(paths, 1):
            pf = pq.ParquetFile(path)
            for g in range(pf.metadata.num_row_groups):
                for row in pf.read_row_group(g, columns=COLUMNS).to_pylist():
                    article_id, title = row["identifier"], row["name"] or ""
                    revision = (row["version"] or {}).get("identifier") or 0
                    if row["date_modified"] and (snapshot is None or row["date_modified"] > snapshot):
                        snapshot = row["date_modified"]
                    if article_id in emitted or latest.get(article_id) != revision:
                        continue
                    meta = only.match(article_id, title) if only else {}
                    if meta is None:
                        continue
                    deep = opts.deep or (deep_list is not None and deep_list.match(article_id, title) is not None)
                    if deep_list is not None and not opts.deep:
                        meta = meta or deep_list.match(article_id, title) or {}
                    sections = json.loads(row["sections"]) if row["sections"] else []
                    chunks = article_chunks(article_id, title, sections, row["abstract"] or "", deep)
                    if not chunks:
                        continue
                    emitted.add(article_id)
                    for c in chunks:
                        out.write(json.dumps(c, ensure_ascii=False) + "\n")
                    n_chunks += len(chunks)
                    n_articles += 1
                    if articles_out:
                        articles_out.write(json.dumps({
                            "article_id": article_id,
                            "article_title": title,
                            "revision_id": revision,
                            "level": meta.get("level"),
                            "topic": meta.get("topic"),
                        }, ensure_ascii=False) + "\n")
            print(f"  [{k}/{len(paths)}] {os.path.basename(path)}: {n_articles:,} articles, "
                  f"{n_chunks:,} chunks ({time.time() - t0:.0f}s)", file=sys.stderr)
    if articles_out:
        articles_out.close()
        if snapshot is not None:
            stamp = snapshot.replace(tzinfo=timezone.utc).timestamp()
            os.utime(opts.articles_out, (stamp, stamp))

    print(f"Wrote {n_chunks:,} chunks from {n_articles:,} articles -> {opts.output}", file=sys.stderr)
    if only:
        missing = only.missing()
        if missing:
            print(f"{len(missing):,} listed articles not found in the dataset, e.g.: "
                  + "; ".join(missing[:10]), file=sys.stderr)


if __name__ == "__main__":
    main()
