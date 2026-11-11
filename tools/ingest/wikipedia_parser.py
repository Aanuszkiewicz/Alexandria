#!/usr/bin/env python3
"""
Stratified Wikipedia Dump Parser & Chunker (Blueprint B)
Partitions Wikipedia articles into:
- Stratum A (Deep-Index, Top ~550,000 articles): Sliding window of 350 tokens with 50-token overlap.
- Stratum B (Breadth-Index, Remaining articles): Single lead section chunk (introductory 1-3 paragraphs).

Conforms to schema in [[stratified-corpus-storage]] and [[lancedb-and-arrow-schema]].
"""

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

# Regex patterns for stripping MediaWiki markup
WIKI_SECTION_RE = re.compile(r"^(={2,6})\s*(.*?)\s*\1\s*$", re.MULTILINE)
WIKI_REF_RE = re.compile(r"<ref[^>]*>.*?</ref>|<ref[^/>]*/>", re.DOTALL | re.IGNORECASE)
WIKI_HTML_RE = re.compile(r"<[^>]+>")
WIKI_TEMPLATE_RE = re.compile(r"\{\{[^{}]*\}\}")
WIKI_FILE_RE = re.compile(r"\[\[(File|Image|Category):[^\]]+\]\]", re.IGNORECASE)
WIKI_LINK_PIPE_RE = re.compile(r"\[\[(?:[^|\]]*\|)?([^\]]+)\]\]")
WIKI_EXTERNAL_LINK_RE = re.compile(r"\[https?://[^\s\]]+(?:\s+([^\]]+))?\]")
WIKI_FORMAT_RE = re.compile(r"'{2,5}")


def clean_wikitext(text: str) -> str:
    """Strip basic wikitext markup while preserving readable sentences and section boundaries."""
    if not text:
        return ""
    # Strip comments
    text = re.sub(r"<!--.*?-->", "", text, flags=re.DOTALL)
    # Strip refs
    text = WIKI_REF_RE.sub("", text)
    # Recursively remove nested templates up to 3 levels
    for _ in range(3):
        text = WIKI_TEMPLATE_RE.sub("", text)
    # Strip file and image links
    text = WIKI_FILE_RE.sub("", text)
    # Convert [[Target|Display]] -> Display, [[Target]] -> Target
    text = WIKI_LINK_PIPE_RE.sub(r"\1", text)
    # Convert [http://example.com Display] -> Display
    text = WIKI_EXTERNAL_LINK_RE.sub(r"\1", text)
    # Strip bold / italics markers
    text = WIKI_FORMAT_RE.sub("", text)
    # Strip html tags
    text = WIKI_HTML_RE.sub("", text)
    # Normalize whitespaces
    lines = [line.strip() for line in text.splitlines()]
    text = "\n".join(line for line in lines if line)
    return text.strip()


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
        self.next_chunk_id = 1_000_000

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

        if stratum == 0:
            # Stratum A: Deep indexing
            sections = split_into_sections(raw_text)
            for sec_path, sec_text in sections:
                cleaned_sec = clean_wikitext(sec_text)
                if not cleaned_sec or len(cleaned_sec) < 40:
                    continue
                windowed = sliding_window_chunk(cleaned_sec)
                for chunk_text in windowed:
                    if len(chunk_text.strip()) < 30:
                        continue
                    chunks.append({
                        "chunk_id": self.next_chunk_id,
                        "article_id": article_id,
                        "article_title": title,
                        "section_path": sec_path,
                        "stratum": 0,
                        "text": chunk_text,
                    })
                    self.next_chunk_id += 1
        else:
            # Stratum B: Lead-only
            lead_text = extract_lead_section(raw_text)
            if lead_text and len(lead_text.strip()) >= 30:
                chunks.append({
                    "chunk_id": self.next_chunk_id,
                    "article_id": article_id,
                    "article_title": title,
                    "section_path": "Lead Section",
                    "stratum": 1,
                    "text": lead_text,
                })
                self.next_chunk_id += 1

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
                            chunks = self.parse_article(current_id, current_title, current_text)
                            for c in chunks:
                                yield c
                        elem.clear()
                        in_page = False
                        in_revision = False


def main():
    if len(sys.argv) < 2:
        print("Usage: wikipedia_parser.py <input.xml[.bz2]|sample.json> [output_chunks.json]")
        sys.exit(1)

    input_path = sys.argv[1]
    output_path = sys.argv[2] if len(sys.argv) > 2 else "output_chunks.json"

    parser = WikipediaDumpParser()
    out_chunks = []

    if input_path.endswith(".json"):
        with open(input_path, "r", encoding="utf-8") as f:
            data = json.load(f)
        for item in data:
            chunks = parser.parse_article(
                article_id=item.get("article_id", 1),
                title=item.get("article_title", "Untitled"),
                raw_text=item.get("text", ""),
                force_stratum=item.get("stratum", None)
            )
            out_chunks.extend(chunks)
    else:
        for chunk in parser.process_xml_stream(input_path):
            out_chunks.append(chunk)

    with open(output_path, "w", encoding="utf-8") as f:
        json.dump(out_chunks, f, indent=2)

    print(f"Parsed {len(out_chunks)} chunks -> {output_path}")


if __name__ == "__main__":
    main()
