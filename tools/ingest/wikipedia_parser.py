#!/usr/bin/env python3
"""
Stratified Wikipedia Dump Parser & Chunker (Blueprint B)
Partitions Wikipedia articles into:
- Stratum A (Deep-Index, Top ~550,000 articles): Sliding window of 350 tokens with 50-token overlap.
- Stratum B (Breadth-Index, Remaining articles): Single lead section chunk (introductory 1-3 paragraphs).

Conforms to schema in [[stratified-corpus-storage]] and [[lancedb-and-arrow-schema]].
"""

import html
import re
import bz2
import xml.etree.ElementTree as ET
from typing import Dict, Generator, List, Optional, Set, Tuple
import json
import os
import sys

# Default chunking parameters per [[stratified-corpus-storage]]
STRATUM_A_TARGET_TOKENS = 350
STRATUM_A_OVERLAP_TOKENS = 50
# chunk_id = article_id * CHUNK_ID_STRIDE + position; no article comes near 10,000 chunks.
CHUNK_ID_STRIDE = 10_000

# Regex patterns for stripping MediaWiki markup
WIKI_SECTION_RE = re.compile(r"^(={2,6})\s*(.*?)\s*\1\s*$", re.MULTILINE)
WIKI_REF_SELF_RE = re.compile(r"<ref\b[^>]*/>", re.IGNORECASE)
WIKI_REF_RE = re.compile(r"<ref\b[^>]*>.*?</ref\s*>", re.DOTALL | re.IGNORECASE)
WIKI_DROP_BLOCK_RE = re.compile(
    r"<(gallery|timeline|imagemap|score|graph|mapframe|templatedata|syntaxhighlight|source|poem)\b[^>]*>.*?</\1\s*>",
    re.DOTALL | re.IGNORECASE,
)
WIKI_MATH_RE = re.compile(r"<math\b[^>]*>(.*?)</math\s*>", re.DOTALL | re.IGNORECASE)
WIKI_HTML_RE = re.compile(r"<[^>]+>")
# Display text may itself contain single brackets: [[One small step|... for [a] man ...]]
WIKI_LINK_PIPE_RE = re.compile(r"\[\[(?:[^|\]]*\|)?((?:[^\]]|\](?!\]))+)\]\]")
WIKI_EXTERNAL_LINK_RE = re.compile(r"\[https?://[^\s\]]+(?:\s+([^\]]+))?\]")
WIKI_FORMAT_RE = re.compile(r"'{2,5}")
WIKI_MAGIC_RE = re.compile(r"__[A-Z]+__")
WIKI_LIST_PREFIX_RE = re.compile(r"^[*#:;]+\s*", re.MULTILINE)

# Sections that hold citations and navigation rather than prose.
SKIP_SECTIONS = {
    "references", "external links", "see also", "further reading", "notes", "bibliography",
    "sources", "citations", "footnotes", "notes and references", "references and notes",
    "works cited", "explanatory notes", "general and cited sources", "general references",
    "cited sources", "selected bibliography", "gallery",
}

# Inline templates whose text belongs in the sentence; every other template is dropped.
KEEP_FIRST_ARG = {"nowrap", "math", "mvar", "small", "em", "sic", "smallcaps", "lang-en", "var", "abbr"}
KEEP_LAST_ARG = {"lang", "transl", "transliteration", "nastaliq"}
# Zero-argument templates that stand for punctuation or spacing.
SYMBOL_TEMPLATES = {
    "mdash": "—", "ndash": "–", "snd": " – ", "spaced ndash": " – ", "dash": "—",
    "nbsp": " ", "tsp": " ", "thinsp": " ", "sp": " ", "-": "", "prime": "′", "pprime": "″",
    "middot": "·", "dot": "·", "bull": "•", "times": "×", "minus": "−",
}
WIKI_SIMPLE_TEMPLATE_RE = re.compile(r"\{\{[^{}]*\}\}")
# Whole table-row lines, including tables opened by templates such as {{s-start}}.
WIKI_TABLE_LINE_RE = re.compile(r"^[ \t]*(\{\||\|\}|\|-|!|\|).*$", re.MULTILINE)


def _split_top_level(inner: str) -> List[str]:
    """Split template arguments on `|`, ignoring pipes inside [[links]] and nested {{templates}}."""
    parts, depth, cur, i = [], 0, [], 0
    while i < len(inner):
        two = inner[i:i + 2]
        if two in ("[[", "{{"):
            depth += 1
            cur.append(two)
            i += 2
        elif two in ("]]", "}}") and depth:
            depth -= 1
            cur.append(two)
            i += 2
        elif inner[i] == "|" and depth == 0:
            parts.append("".join(cur))
            cur = []
            i += 1
        else:
            cur.append(inner[i])
            i += 1
    parts.append("".join(cur))
    return parts


def _template_text(inner: str) -> str:
    """Readable text for a few inline templates (`{{convert|10|km}}` -> `10 km`), else ''."""
    parts = [p.strip() for p in _split_top_level(inner)]
    name = parts[0].lower().strip()
    args = [p for p in parts[1:] if "=" not in p]
    if name in SYMBOL_TEMPLATES:
        return SYMBOL_TEMPLATES[name]
    if not args:
        return ""
    if name in ("convert", "cvt"):
        return " ".join(args[:2])
    if name in KEEP_FIRST_ARG:
        return args[0]
    if name in KEEP_LAST_ARG:
        return args[-1]
    return ""


def _strip_nested(text: str, open_tok: str, close_tok: str, replace=None) -> str:
    """Remove balanced `open_tok ... close_tok` spans (nesting-aware). `replace(inner)` may
    return text to keep in place of a top-level span."""
    out = []
    depth = 0
    start = 0
    i = 0
    n = len(text)
    lo, lc = len(open_tok), len(close_tok)
    while i < n:
        if text.startswith(open_tok, i):
            if depth == 0:
                out.append(text[start:i])
                span_start = i
            depth += 1
            i += lo
        elif depth and text.startswith(close_tok, i):
            depth -= 1
            i += lc
            if depth == 0:
                if replace:
                    out.append(replace(text[span_start + lo:i - lc]))
                start = i
        else:
            i += 1
    if depth == 0:
        out.append(text[start:])
    return "".join(out)


def _strip_file_links(text: str) -> str:
    """Drop [[File:...]] / [[Image:...]] / [[Category:...]], whose captions may contain links."""
    out = []
    i = 0
    pattern = re.compile(r"\[\[\s*(File|Image|Category)\s*:", re.IGNORECASE)
    while True:
        m = pattern.search(text, i)
        if not m:
            out.append(text[i:])
            break
        out.append(text[i:m.start()])
        depth = 0
        j = m.start()
        while j < len(text):
            if text.startswith("[[", j):
                depth += 1
                j += 2
            elif text.startswith("]]", j):
                depth -= 1
                j += 2
                if depth == 0:
                    break
            else:
                j += 1
        i = j
    return "".join(out)


def clean_wikitext(text: str) -> str:
    """Convert wikitext to plain readable prose (math kept as $...$ for the app's KaTeX)."""
    if not text:
        return ""
    text = re.sub(r"<!--.*?-->", "", text, flags=re.DOTALL)
    text = WIKI_REF_SELF_RE.sub("", text)
    text = WIKI_REF_RE.sub("", text)
    text = WIKI_DROP_BLOCK_RE.sub("", text)
    # LaTeX is full of braces, so park it while templates and tables are removed.
    maths: List[str] = []

    def park(m):
        maths.append("$" + " ".join(m.group(1).split()) + "$")
        return f"\x00MATH{len(maths) - 1}\x00"

    text = WIKI_MATH_RE.sub(park, text)
    text = _strip_nested(text, "{|", "|}")                       # tables
    text = _strip_nested(text, "{{", "}}", _template_text)        # templates (infoboxes, navboxes, ...)
    # Safety net for unbalanced source markup: leftover simple templates and table rows.
    for _ in range(3):
        text = WIKI_SIMPLE_TEMPLATE_RE.sub(lambda m: _template_text(m.group(0)[2:-2]), text)
    text = WIKI_TABLE_LINE_RE.sub("", text)
    text = text.replace("{{", "").replace("}}", "")
    text = re.sub(r"\x00MATH(\d+)\x00", lambda m: maths[int(m.group(1))], text)
    text = _strip_file_links(text)
    text = WIKI_LINK_PIPE_RE.sub(r"\1", text)
    text = WIKI_EXTERNAL_LINK_RE.sub(lambda m: m.group(1) or "", text)
    text = WIKI_FORMAT_RE.sub("", text)
    text = WIKI_MAGIC_RE.sub("", text)
    text = WIKI_HTML_RE.sub("", text)
    text = html.unescape(text).replace(" ", " ")
    text = WIKI_LIST_PREFIX_RE.sub("", text)
    # Leftover empty brackets from removed content, and spaces before punctuation.
    # e.g. "A tsunami (; from, ) is" once pronunciation/etymology templates are gone.
    # Dots are excluded so a quoted "(...)" ellipsis survives.
    text = re.sub(r"\s?\((?:\s|[;,:]|\b(?:from|or|also|and|lit)\b)*\)", "", text)
    text = re.sub(r"[ \t]+([,.;:])", r"\1", text)
    text = re.sub(r"[ \t]{2,}", " ", text)
    lines = [line.strip() for line in text.splitlines()]
    return "\n".join(line for line in lines if line).strip()


def extract_lead_section(raw_text: str) -> str:
    """Extract introductory paragraphs prior to the first section header (Stratum B)."""
    match = WIKI_SECTION_RE.search(raw_text)
    if match:
        lead_raw = raw_text[:match.start()]
    else:
        lead_raw = raw_text

    cleaned = clean_wikitext(lead_raw)
    paragraphs = [p.strip() for p in cleaned.split("\n\n") if len(p.strip()) > 30]
    # Return first 1-3 meaningful paragraphs
    return "\n\n".join(paragraphs[:3]) if paragraphs else cleaned


def split_into_sections(raw_text: str) -> List[Tuple[str, str]]:
    """Split full wikitext into (section_path, content) blocks."""
    sections = []
    lines = raw_text.splitlines()
    current_path = ["Lead Section"]
    current_content = []

    for line in lines:
        match = WIKI_SECTION_RE.match(line)
        if match:
            # Save prior section
            content_str = "\n".join(current_content).strip()
            if content_str:
                sections.append((" > ".join(current_path), content_str))
            current_content = []

            level = len(match.group(1)) - 1  # == -> level 1
            sec_title = match.group(2).strip()
            # Update path hierarchy
            current_path = current_path[:level]
            if len(current_path) < level:
                current_path.extend([""] * (level - len(current_path)))
            if level <= len(current_path):
                current_path[level - 1] = sec_title
            else:
                current_path.append(sec_title)
        else:
            current_content.append(line)

    if current_content:
        content_str = "\n".join(current_content).strip()
        if content_str:
            sections.append((" > ".join(current_path), content_str))

    return sections


def sliding_window_chunk(
    text: str,
    target_tokens: int = STRATUM_A_TARGET_TOKENS,
    overlap_tokens: int = STRATUM_A_OVERLAP_TOKENS
) -> List[str]:
    """Token-approximate sliding window chunker (1 token ~= 1 word/4 chars)."""
    words = text.split()
    if not words:
        return []
    if len(words) <= target_tokens:
        return [" ".join(words)]

    chunks = []
    step = max(1, target_tokens - overlap_tokens)
    for i in range(0, len(words), step):
        chunk_words = words[i:i + target_tokens]
        if not chunk_words:
            break
        chunks.append(" ".join(chunk_words))
        if i + target_tokens >= len(words):
            break

    return chunks


class WikipediaDumpParser:
    """Streaming parser for Wikipedia multistream XML dumps and JSONL streams."""

    def __init__(self, vital_or_top_page_ids: Optional[Set[int]] = None):
        self.vital_page_ids = vital_or_top_page_ids or set()
        self.force_stratum: Optional[int] = None

    def parse_article(
        self,
        article_id: int,
        title: str,
        raw_text: str,
        force_stratum: Optional[int] = None
    ) -> List[Dict]:
        """
        Partition article into chunks according to Stratum A or Stratum B rules.
        Stratum 0 = Stratum A (Deep, sliding window)
        Stratum 1 = Stratum B (Lead-only)
        """
        if raw_text.lstrip()[:9].upper() == "#REDIRECT":
            return []
        # Exclude internal Wikipedia namespaces (Talk, User, Special, File, etc.)
        if ":" in title and not title.startswith("Category:"):
            return []

        # Determine stratum:
        if force_stratum is not None:
            stratum = force_stratum
        elif article_id in self.vital_page_ids:
            stratum = 0
        else:
            stratum = 1

        chunks = []

        def chunk_id() -> int:
            # Stable across rebuilds: the article's page id plus the chunk's position in it.
            return article_id * CHUNK_ID_STRIDE + len(chunks)

        if stratum == 0:
            # Stratum A: Deep indexing
            sections = split_into_sections(raw_text)
            for sec_path, sec_text in sections:
                if any(part.strip().lower() in SKIP_SECTIONS for part in sec_path.split(" > ")):
                    continue
                cleaned_sec = clean_wikitext(sec_text)
                if not cleaned_sec or len(cleaned_sec) < 40:
                    continue
                windowed = sliding_window_chunk(cleaned_sec)
                for chunk_text in windowed:
                    if len(chunk_text.strip()) < 30:
                        continue
                    if len(chunks) >= CHUNK_ID_STRIDE:
                        break
                    chunks.append({
                        "chunk_id": chunk_id(),
                        "article_id": article_id,
                        "article_title": title,
                        "section_path": sec_path,
                        "stratum": 0,
                        "text": chunk_text,
                    })
        else:
            # Stratum B: Lead-only
            lead_text = extract_lead_section(raw_text)
            if lead_text and len(lead_text.strip()) >= 30:
                chunks.append({
                    "chunk_id": chunk_id(),
                    "article_id": article_id,
                    "article_title": title,
                    "section_path": "Lead Section",
                    "stratum": 1,
                    "text": lead_text,
                })

        return chunks

    def process_xml_stream(self, xml_file_path: str) -> Generator[Dict, None, None]:
        """Streaming generator over uncompressed or bzip2 compressed XML dump."""
        is_bz2 = xml_file_path.endswith(".bz2")
        open_fn = bz2.open if is_bz2 else open

        with open_fn(xml_file_path, "rt", encoding="utf-8", errors="replace") as f:
            current_id = None
            current_title = None
            current_text = None
            in_page = False
            in_revision = False

            for event, elem in ET.iterparse(f, events=("start", "end")):
                tag = elem.tag.split("}")[-1]  # strip XML namespace

                if event == "start":
                    if tag == "page":
                        in_page = True
                        current_id = None
                        current_title = None
                        current_text = None
                    elif tag == "revision" and in_page:
                        in_revision = True
                elif event == "end":
                    if tag == "title" and in_page and not in_revision:
                        current_title = elem.text or ""
                    elif tag == "id" and in_page and not in_revision:
                        try:
                            current_id = int(elem.text or "0")
                        except ValueError:
                            current_id = 0
                    elif tag == "text" and in_revision:
                        current_text = elem.text or ""
                    elif tag == "page":
                        if current_id and current_title and current_text:
                            chunks = self.parse_article(current_id, current_title, current_text, self.force_stratum)
                            for c in chunks:
                                yield c
                        elem.clear()
                        in_page = False
                        in_revision = False


def iter_chunks(parser: "WikipediaDumpParser", input_path: str, deep: bool = False):
    """Articles from a sample JSON array, raw article JSONL (fetch_vital_articles.py), or an
    XML dump. `deep` indexes every article fully (Stratum A)."""
    force = 0 if deep else None
    if input_path.endswith(".json"):
        with open(input_path, "r", encoding="utf-8") as f:
            data = json.load(f)
        for item in data:
            yield from parser.parse_article(
                article_id=item.get("article_id", 1),
                title=item.get("article_title", "Untitled"),
                raw_text=item.get("text", ""),
                force_stratum=force if deep else item.get("stratum", None),
            )
    elif input_path.endswith(".jsonl"):
        with open(input_path, "r", encoding="utf-8") as f:
            for line in f:
                if not line.strip():
                    continue
                item = json.loads(line)
                yield from parser.parse_article(
                    article_id=item["article_id"],
                    title=item["article_title"],
                    raw_text=item.get("text", ""),
                    force_stratum=force,
                )
    else:
        if deep:
            parser.force_stratum = 0
        yield from parser.process_xml_stream(input_path)


def main():
    import argparse
    ap = argparse.ArgumentParser(description="Parse Wikipedia articles into retrieval chunks.")
    ap.add_argument("input", help="sample .json, raw article .jsonl, or .xml[.bz2] dump")
    ap.add_argument("output", nargs="?", default="output_chunks.jsonl",
                    help=".jsonl is streamed and required for large inputs; .json writes an array")
    ap.add_argument("--deep", action="store_true", help="index every article fully (Stratum A)")
    opts = ap.parse_args()

    parser = WikipediaDumpParser()
    count = 0
    articles = set()
    if opts.output.endswith(".jsonl"):
        with open(opts.output, "w", encoding="utf-8") as f:
            for chunk in iter_chunks(parser, opts.input, opts.deep):
                f.write(json.dumps(chunk, ensure_ascii=False))
                f.write("\n")
                count += 1
                articles.add(chunk["article_id"])
                if count % 100_000 == 0:
                    print(f"  {count:,} chunks", file=sys.stderr)
    else:
        out_chunks = list(iter_chunks(parser, opts.input, opts.deep))
        count = len(out_chunks)
        articles = {c["article_id"] for c in out_chunks}
        with open(opts.output, "w", encoding="utf-8") as f:
            json.dump(out_chunks, f, indent=2)

    print(f"Parsed {count:,} chunks from {len(articles):,} articles -> {opts.output}")


if __name__ == "__main__":
    main()
