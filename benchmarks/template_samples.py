"""Rebuild the mixed and Emotion-only template samples locally. Does not run inference."""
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


def draw(options, questions, seen, seed, count, *, emotion_only=False):
    rng = random.Random(seed)
    samples = [[] for _ in range(count)]
    tasks = ("emotion",) if emotion_only else ("sst2", "ag_news", "emotion", "banking77")
    for name in tasks:
        table = pq.read_table(sample.base / f"{name}_train.parquet")
        column = "sentence" if name == "sst2" else "text"
        pool = list(zip(table[column].to_pylist(), table["label"].to_pylist(), strict=True))
        rng.shuffle(pool)
        labels = options[name]
        for rows in samples:
            added = 0
            while added < 1000 // len(tasks):
                text, gold = pool.pop()
                text = " ".join(text.split())
                if not text or text.casefold() in seen:
                    continue
                seen.add(text.casefold())
                rows.append(dict(question=questions[tuple(labels)], text=text,
                                 choices=labels, expected=labels[gold]))
                added += 1
    if not emotion_only:
        for rows in samples:
            rng.shuffle(rows)
    return samples


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("sources", type=Path)
    parser.add_argument("output", type=Path, help="new directory for the JSON files")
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
    extra = draw(options, questions, seen, 2026122304, 2, emotion_only=True)
    prompts = {}
    for name in ("emotion", "banking77"):
        spec = json.loads((ROOT / "examples" / f"{name}.json").read_bytes())
        if spec["choices"] != options[name]:
            parser.error(f"Choice order differs for {name}")
        prompts[tuple(spec["choices"])] = spec["question"]
    variants = {"base": {}, "previous": {tuple(options["emotion"]): PREVIOUS}, "templates": prompts}
    for rows, digest in zip(samples, BASELINES, strict=True):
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
