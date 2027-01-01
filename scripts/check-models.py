#!/usr/bin/env python3
"""Look for new language models worth testing in Alexandria. It only suggests; the catalog in
src-tauri/src/models.rs changes by hand, after the answer evaluation.

    python3 scripts/check-models.py              # print what it finds
    python3 scripts/check-models.py --days 120   # look further back
    python3 scripts/check-models.py --issue      # open a GitHub issue if anything is new (needs gh)
    python3 scripts/check-models.py --catalog    # check the catalog's context memory against the model files

Each suggestion is a recent GGUF from a publisher below, under an open licence, whose 4-bit version is
one file that fits a Mac in the catalog's range. It says whether the pinned llama.cpp can load it.
"""
import argparse
import json
import re
import struct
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
CONTEXT = 32768  # the context window to assume for a model that isn't in the catalog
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


def header(url):
    """The architecture settings at the start of a GGUF file, without downloading the rest."""
    plain = {0: "B", 1: "b", 2: "H", 3: "h", 4: "I", 5: "i", 6: "f", 7: "?", 10: "Q", 11: "q", 12: "d"}
    for size in (1 << 20, 1 << 24):
        req = urllib.request.Request(url, headers={"User-Agent": "model-watch", "Range": f"bytes=0-{size - 1}"})
        with urllib.request.urlopen(req, timeout=60) as r:
            data = r.read(size)
        pos = 24

        def number(fmt):
            nonlocal pos
            value = struct.unpack_from("<" + fmt, data, pos)[0]
            pos += struct.calcsize("<" + fmt)
            return value

        def value(kind):
            nonlocal pos
            if kind == 8:
                length = number("Q")
                pos += length
                return data[pos - length:pos].decode("utf-8", "replace")
            if kind == 9:
                inner, count = number("I"), number("Q")
                return [value(inner) for _ in range(count)]
            return number(plain[kind])

        try:
            fields = {}
            for _ in range(struct.unpack_from("<Q", data, 16)[0]):
                key = value(8)
                if key.startswith("tokenizer."):
                    break
                fields[key] = value(number("I"))
            return fields
        except struct.error:
            continue
    raise ValueError(f"couldn't read the settings in {url}")


def context_mb(fields, window):
    """Memory the context takes: a key and a value, at 16 bits, for each token in each attention layer."""
    arch = fields["general.architecture"]

    def setting(name, default=None):
        return fields.get(f"{arch}.{name}", default)

    def per_layer(setting_value, layer):
        return setting_value[layer] if isinstance(setting_value, list) else setting_value

    layers, heads = setting("block_count"), setting("attention.head_count")
    kv_heads = setting("attention.head_count_kv", heads)
    sliding, every = setting("attention.sliding_window", 0), setting("full_attention_interval", 1)
    # gpt-oss files leave this out; llama.cpp alternates the layers, starting with a sliding one.
    pattern = setting("attention.sliding_window_pattern", [i % 2 == 0 for i in range(layers)] if arch == "gpt-oss" else None)
    total = 0
    for i in range(layers - setting("attention.shared_kv_layers", 0)):
        if (i + 1) % every:
            continue  # a recurrent layer, whose state is small and doesn't grow
        slides = bool(sliding and isinstance(pattern, list) and pattern[i])
        suffix = "_swa" if slides and setting("attention.key_length_swa") else ""
        size = setting("embedding_length") // per_layer(heads, i)
        width = setting("attention.key_length" + suffix, size) + setting("attention.value_length" + suffix, size)
        # A sliding layer keeps its window plus one batch of 512.
        cells = min(window, sliding + 512) if slides else window
        total += 2 * width * per_layer(kv_heads, i) * cells
    return round(total / 1e6)


def mac_memory(size, context):
    """`min_ram_gb` in models.rs, using its constants. None if no Mac in its list is large enough."""
    source = (ROOT / "src-tauri/src/models.rs").read_text()

    def const(name):
        return int(re.search(rf"const {name}: u64 = ([\d_]+);", source).group(1))

    macs = [int(n) for n in re.search(r"const MAC_MEMORY_GB: .*= \[(.*)\];", source).group(1).split(",")]
    engine = size + (context + const("ENGINE_MB")) * 10**6
    needed = max(engine + const("SYSTEM_MB") * 10**6, engine * 100 // const("GPU_PERCENT"))
    return next((gb for gb in macs if gb << 30 >= needed), None)


def check_catalog():
    """Compare each catalog entry's context memory with what its file says. True if they all agree."""
    source = (ROOT / "src-tauri/src/models.rs").read_text()
    entries = re.findall(r'm\("([^"]+)",[^\n]*\n\s*"([^"]+)", "([0-9a-f]*)", "([^"]+)",\s*([\d_]+), "[^"]*",\s*"[^"]+", (\d+), (\d+),', source)
    if len(entries) != len(re.findall(r'^ +m\("', source, re.M)):
        sys.exit("Couldn't read every entry in models.rs")
    good = True
    for model, repo, revision, filename, size, window, listed in entries:
        if not revision:
            print(f"     {model}: no longer published")
            continue
        found = context_mb(header(f"https://huggingface.co/{repo}/resolve/{revision}/{filename}"), int(window))
        good &= found == int(listed)
        print(f"{'ok  ' if found == int(listed) else 'FAIL'} {model}: context {found} MB, catalog says {listed}; "
              f"needs a {mac_memory(int(size), found)} GB Mac")
    return good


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
            file = min(files, key=lambda f: f["size"])
            size = file["size"] / 1e9
            try:
                url = f"https://huggingface.co/{repo}/resolve/main/{urllib.parse.quote(file['path'])}"
                context = context_mb(header(url), CONTEXT)
            except (KeyError, TypeError, ValueError, IndexError, OSError) as e:
                print(f"Skipped {repo}: can't work out its memory ({e!r})", file=sys.stderr)
                continue
            memory = mac_memory(file["size"], context)
            if memory is None or memory > 48:
                continue
            arch = (info.get("gguf") or {}).get("architecture") or "unknown"
            found[name] = {
                "repo": repo, "size": size, "context": context / 1e3, "memory": memory, "licence": licence, "arch": arch,
                "loads": arch in known, "created": model["createdAt"][:10], "downloads": model.get("downloads", 0),
            }
    if listed == 0:
        sys.exit("Hugging Face listed no models at all, so something is wrong")
    return build, sorted(found.values(), key=lambda m: (not m["loads"], m["memory"], -m["downloads"]))


def report(build, models):
    lines = [
        "New models that might suit Alexandria. Nothing has been tested or changed.", "",
        f"| Model | Mac memory | 4-bit size | Context | Licence | Loads in our engine ({build}) | Published | Downloads |",
        "| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |",
    ]
    for m in models:
        arch = re.sub(r"[^\w.-]", "", m["arch"])
        loads = "Should load" if m["loads"] else f"Needs a newer engine (`{arch}`)"
        lines.append(f"| [{m['repo']}](https://huggingface.co/{m['repo']}) | {m['memory']} GB | {m['size']:.1f} GB | {m['context']:.1f} GB | "
                     f"{m['licence']} | {loads} | {m['created']} | {m['downloads']:,} |")
    lines += [
        "", f"Mac memory is calculated from the file and a {CONTEXT:,}-token context, not measured.",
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
    ap.add_argument("--catalog", action="store_true", help="check the catalog's context memory instead")
    opts = ap.parse_args()
    if opts.catalog:
        sys.exit(0 if check_catalog() else 1)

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
