#!/usr/bin/env python3
"""Look for new language models worth testing in Alexandria. It only suggests; the catalog in
src-tauri/src/models.rs changes by hand, after the answer evaluation.

    python3 scripts/check-models.py              # print what it finds
    python3 scripts/check-models.py --days 120   # look further back
    python3 scripts/check-models.py --issue      # open a GitHub issue if anything is new (needs gh)

Each suggestion is a recent GGUF from a publisher below, under an open licence, whose 4-bit version is
one file that fits a Mac in the catalog's range. It says whether the pinned llama.cpp can load it.
"""
import argparse
import json
import re
import subprocess
import sys
import time
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LABEL = "model-watch"
# Unsloth packages most makers' models; the others publish their own GGUFs.
PUBLISHERS = [
    "unsloth", "Qwen", "google", "ibm-granite", "mistralai", "openai", "deepseek-ai", "microsoft",
    "nvidia", "allenai", "HuggingFaceTB", "openbmb", "ornith-ai", "LiquidAI",
]
LICENCES = {"apache-2.0", "mit"}
MIN_DOWNLOADS = 5_000
# Largest 4-bit file, in GB, for each amount of memory (as in the current catalog).
MEMORY = [(3.5, 8), (7.5, 16), (18, 32), (24, 48)]
# Not general chat models.
SKIP = re.compile(
    r"embed|rerank|guard|shield|image|video|audio|speech|voice|tts|asr|ocr|docling|vision|medgemma|math|"
    r"coder|code|uncensored|abliterated|base|mmproj|draft|dflash|mtp|flux|diffusion|safeguard|switch|dspark|^wan\d|minicpm-[vo]-", re.I)
QUANT = re.compile(r"(^|[-_.])(UD-)?Q4_K_(M|XL)\.gguf$", re.I)


def get(url, parse=True):
    for attempt in range(4):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "model-watch"})
            with urllib.request.urlopen(req, timeout=30) as r:
                text = r.read().decode()
            return json.loads(text) if parse else text
        except OSError:
            if attempt == 3:
                raise
            time.sleep(2 ** attempt * 2)


def short_name(repo):
    """`unsloth/Qwen3.5-9B-GGUF` and `Qwen/Qwen3.5-9B-GGUF` are the same model."""
    return re.sub(r"[-_]?gguf$", "", repo.split("/")[-1], flags=re.I).lower()


def engine():
    """The pinned llama.cpp build and the model architectures it can load."""
    script = (ROOT / "scripts/fetch-engine.sh").read_text()
    build = re.search(r"^BUILD=(\S+)", script, re.M).group(1)
    source = get(f"https://raw.githubusercontent.com/ggml-org/llama.cpp/{build}/src/llama-arch.cpp", parse=False)
    known = set(re.findall(r'\{\s*LLM_ARCH_\w+,\s*"([^"]+)"', source))
    if len(known) < 50:
        sys.exit(f"Couldn't read the architectures llama.cpp {build} supports")
    return build, known


def candidates(days):
    catalog = (ROOT / "src-tauri/src/models.rs").read_text().lower()
    build, known = engine()
    since = datetime.now(timezone.utc) - timedelta(days=days)
    found, listed = {}, 0
    for publisher in PUBLISHERS:
        query = urllib.parse.urlencode({"author": publisher, "filter": "gguf", "sort": "createdAt", "direction": -1, "limit": 100})
        for model in get(f"https://huggingface.co/api/models?{query}"):
            listed += 1
            repo, name = model["id"], short_name(model["id"])
            if datetime.fromisoformat(model["createdAt"].replace("Z", "+00:00")) < since:
                break
            if name in found or SKIP.search(name) or model.get("downloads", 0) < MIN_DOWNLOADS or f"/{name}-gguf" in catalog:
                continue
            info = get(f"https://huggingface.co/api/models/{repo}")
            licence = (info.get("cardData") or {}).get("license")
            if licence not in LICENCES:
                continue
            # Named after the model: others are helpers, such as draft models and image encoders.
            files = [f for f in get(f"https://huggingface.co/api/models/{repo}/tree/main")
                     if QUANT.search(f["path"]) and f["path"].lower().startswith(name)]
            if not files:
                continue
            size = min(f["size"] for f in files) / 1e9
            memory = next((gb for limit, gb in MEMORY if size <= limit), None)
            if memory is None:
                continue
            arch = (info.get("gguf") or {}).get("architecture") or "unknown"
            found[name] = {
                "repo": repo, "size": size, "memory": memory, "licence": licence, "arch": arch,
                "loads": arch in known, "created": model["createdAt"][:10], "downloads": model.get("downloads", 0),
            }
    if listed == 0:
        sys.exit("Hugging Face listed no models at all, so something is wrong")
    return build, sorted(found.values(), key=lambda m: (not m["loads"], m["memory"], -m["downloads"]))


def report(build, models):
    lines = [
        "New models that might suit Alexandria. Nothing has been tested or changed.", "",
        f"| Model | Mac memory | 4-bit size | Licence | Loads in our engine ({build}) | Published | Downloads |",
        "| :--- | :--- | :--- | :--- | :--- | :--- | :--- |",
    ]
    for m in models:
        arch = re.sub(r"[^\w.-]", "", m["arch"])
        loads = "Should load" if m["loads"] else f"Needs a newer engine (`{arch}`)"
        lines.append(f"| [{m['repo']}](https://huggingface.co/{m['repo']}) | {m['memory']} GB | {m['size']:.1f} GB | "
                     f"{m['licence']} | {loads} | {m['created']} | {m['downloads']:,} |")
    lines += [
        "", "**Before adding one:** put it in `src-tauri/src/models.rs`, then compare it with the current default for that "
        "amount of memory:", "", "```bash",
        "cargo run --release --manifest-path src-tauri/Cargo.toml --example answer_eval -- --model ID", "```", "",
        "Switch only if it does better on citations and on questions nothing can answer, without being much slower.",
    ]
    return "\n".join(lines)


def gh(*args, **kw):
    return subprocess.run(["gh", *args], check=True, text=True, capture_output=True, **kw).stdout


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--days", type=int, default=45, help="how recent a model must be (default 45)")
    ap.add_argument("--issue", action="store_true", help="open an issue for models no earlier issue listed")
    opts = ap.parse_args()

    build, models = candidates(opts.days)
    if opts.issue:
        gh("label", "create", LABEL, "--force", "--color", "0E8A16", "--description", "New models to consider")
        issues = json.loads(gh("issue", "list", "--label", LABEL, "--state", "all", "--limit", "500", "--json", "body"))
        seen = {short_name(r) for i in issues for r in re.findall(r"\]\(https://huggingface\.co/([\w.-]+/[\w.-]+)\)", i["body"])}
        models = [m for m in models if short_name(m["repo"]) not in seen]
    if not models:
        print("No new models to suggest.")
        return
    body = report(build, models)
    print(body)
    if opts.issue:
        title = f"New models to consider ({datetime.now(timezone.utc):%Y-%m-%d})"
        print(gh("issue", "create", "--title", title, "--label", LABEL, "--body-file", "-", input=body))


if __name__ == "__main__":
    main()
