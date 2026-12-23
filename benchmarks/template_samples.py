"""Rebuild template or adaptive formatting samples locally. Does not run inference."""
import argparse
import hashlib
import json
from pathlib import Path
import random

import pyarrow.parquet as pq

import sample


ROOT = Path(__file__).resolve().parents[1]
PREVIOUS = (
    "Classify the first explicit feeling term after feel, felt or feeling by its literal emotion family, "
    "even under negation. Ignore later changes of mood. Prefer joy for positive self-evaluations and "
    "sadness for negative self-evaluations. Reserve love for affection, fear for threat or anxiety, "
    "surprise for astonishment, anger for hostility or irritation."
)
BASELINES = [
    "c19609436a83f3415d3b70e7b20ffa99a56559f70bee46defaa7ee4a14cbfa1d",
    "6d95d03aa1d7dbfed9955e5a6de00f7e9d33ffe35e440900e0c9d92aead43565",
    "fd0cff4e64d525049f8e03a7ae13dcfcc1fb0e6ae5f1705db77c268b1d27109f",
]
ADAPTIVE = [
    "f34ca77174c305a5439f9f38b524dbfb4d47241c319865c5c4cd3705519244d5",
    "fd68a69e8da3261c633c70031291b635e8f2deb48383b1c17c689754984e3c65",
    "63d56e469d08a56c371a33d12c34398f0f4af6a9e501a70bbf14b059a90c5654",
    "3351bc06dd0aab3354fb6c6ed8bc37654f6399dd6371881f0d069a01f92bc47f",
]
THROUGHPUT = [
    "dc8a27b1e80570fcea485e8b2033503e0eb5a21cf076751ebadb419d9eb86899",
    "9e389b0c35db9980c8f66efca1b82de6d0351e9c8455d5bc679cc8a8e49b3e9b",
    "df318a434dce34456136cab32e50fbfc76e960c2fc283b467b8927f73140476d",
]
ADAPTIVE4W = [
    "dcbbe1c9cbb265241f6df84a70e692f3f55e4ddcac8c3961763584e38ba79670",
    "5190b88a5ebba9a65d71d73e46ad1525c07d7fe4d9b63c73aa8eb036d71433c7",
    "9a906cb4c46db834c943f9473d3414603d35900d34c569066aba35328329f5b0",
]


def draw(options, questions, seen, seed, count, *, only=None, size=1000):
    rng = random.Random(seed)
    samples = [[] for _ in range(count)]
    tasks = (only,) if only else ("sst2", "ag_news", "emotion", "banking77")
    for name in tasks:
        table = pq.read_table(sample.base / f"{name}_train.parquet")
        column = "sentence" if name == "sst2" else "text"
        pool = list(zip(table[column].to_pylist(), table["label"].to_pylist(), strict=True))
        rng.shuffle(pool)
        labels = options[name]
        for rows in samples:
            added = 0
            while added < size // len(tasks):
                text, gold = pool.pop()
                text = " ".join(text.split())
                if not text or text.casefold() in seen:
                    continue
                seen.add(text.casefold())
                rows.append(dict(question=questions[tuple(labels)], text=text,
                                 choices=labels, expected=labels[gold]))
                added += 1
    if not only:
        for rows in samples:
            rng.shuffle(rows)
    return samples


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("sources", type=Path)
    parser.add_argument("output", type=Path, help="new directory for the JSON files")
    selection = parser.add_mutually_exclusive_group()
    selection.add_argument("--adaptive", action="store_true",
                           help="write the four original adaptive formatting samples")
    selection.add_argument("--throughput", action="store_true",
                           help="write the three separate adaptive throughput samples")
    selection.add_argument("--adaptive4w", action="store_true",
                           help="write the three weighted four-item adaptive samples")
    args = parser.parse_args()
    sample.base = args.sources
    manifest = json.loads((ROOT / "benchmarks/provenance.json").read_bytes())
    for name, digest in manifest["sources"].items():
        with (args.sources / name).open("rb") as stream:
            if hashlib.file_digest(stream, "sha256").hexdigest() != digest:
                parser.error(f"Source mismatch for {name}")
    options = json.loads(sample.load("options.json"))
    pool = sample.rebuild()
    original, _ = sample.sample(pool)
    questions = {tuple(r["choices"]): r["question"] for r in original}
    seen = {text.casefold() for _, _, text in pool}
    # Exclude both earlier development samples before drawing validation rows.
    draw(options, questions, seen, 20261223, 2)
    samples = draw(options, questions, seen, 730223, 3)
    extra = draw(options, questions, seen, 2026122304, 2, only="emotion")
    prompts = {}
    for name in ("emotion", "banking77"):
        spec = json.loads((ROOT / "examples" / f"{name}.json").read_bytes())
        if spec["choices"] != options[name]:
            parser.error(f"Choice order differs for {name}")
        prompts[tuple(spec["choices"])] = spec["question"]
    variants = {"base": {}, "previous": {tuple(options["emotion"]): PREVIOUS}, "templates": prompts}
    digests = BASELINES
    if args.adaptive or args.throughput or args.adaptive4w:
        # Each draw updates seen. Exclude all earlier study rows from later draws.
        questions.update(prompts)
        samples = draw(options, questions, seen, 740223, len(ADAPTIVE))
        variants, digests, extra = {"adaptive": {}}, ADAPTIVE, []
        if args.throughput or args.adaptive4w:
            samples = draw(options, questions, seen, 740224, len(THROUGHPUT))
            variants, digests = {"throughput": {}}, THROUGHPUT
        if args.adaptive4w:
            draw(options, questions, seen, 740225, 4)
            draw(options, questions, seen, 740226, 2, only="banking77", size=750)
            samples = draw(options, questions, seen, 740227, len(ADAPTIVE4W))
            variants, digests = {"adaptive4w": {}}, ADAPTIVE4W
    for rows, digest in zip(samples, digests, strict=True):
        if hashlib.sha256(json.dumps(rows).encode()).hexdigest() != digest:
            parser.error("Validation rows differ from the reference sample")
    if args.output.exists():
        parser.error("Choose a new output directory")
    args.output.mkdir(parents=True)
    sets = {str(i): rows for i, rows in enumerate(samples, 1)}
    sets.update({f"emotion{i}": rows for i, rows in enumerate(extra, 1)})
    for prefix, rows in sets.items():
        for name, overrides in variants.items():
            if prefix.startswith("emotion") and name == "base":
                continue
            items = [dict(r, question=overrides.get(tuple(r["choices"]), r["question"])) for r in rows]
            (args.output / f"{prefix}-{name}.json").write_bytes(json.dumps(items).encode())


if __name__ == "__main__":
    main()
