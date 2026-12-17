"""Rebuild the public evaluation from locally downloaded datasets."""

import hashlib
import json
import random
import sys
from pathlib import Path

import pyarrow.parquet as pq


def load(name):
    return (base / name).read_text(encoding="utf8")


def rebuild():
    rng = random.Random(20260921)
    splits = {"fit": [], "dev": [], "eval": []}
    for name in ("sst2", "ag_news", "emotion", "banking77"):
        pool = []
        for part in ("train", "test", "validation"):
            if part == "validation" and name in ("banking77", "ag_news"):
                continue
            if part == "test" and name == "sst2":
                # Keep the original positions of unlabeled test rows.
                pool.extend([("unlabeled", -1)] * 1821)
                continue
            table = pq.read_table(base / f"{name}_{part}.parquet")
            field = "sentence" if name == "sst2" else "text"
            pool.extend(zip(table[field].to_pylist(), table["label"].to_pylist()))
        order = list(range(len(pool)))
        rng.shuffle(order)
        for key, start, end in (("fit", 0, 2000), ("dev", 2000, 3000), ("eval", 3000, 5500)):
            for index in order[start:end]:
                text, label = pool[index]
                splits[key].append((name, label, " ".join(text.split())))

    reference = json.loads(load("split_indices.json"))
    for key, rows in splits.items():
        rng.shuffle(rows)
        expected = [(row["dataset"], row["label"]) for row in reference[key]]
        if [(name, label) for name, label, _ in rows] != expected:
            raise ValueError(f"Source rows differ from benchmark split {key}")
    return splits["eval"]


def sample(rows):
    options = json.loads(load("options.json"))
    predictions = [json.loads(line) for line in load("predictions.jsonl").splitlines()]
    if len(rows) != 10000 or len(predictions) != len(rows):
        raise ValueError("Expected 10,000 evaluation rows and predictions")
    questions = {
        "sst2": "What is the sentiment?",
        "emotion": "What emotion does the writer express?",
        "ag_news": "What is the news topic?",
        "banking77": "What is the banking intent?",
    }
    eligible = {name: [] for name in questions}
    for index, (name, gold, text) in enumerate(rows):
        pred = predictions[index]
        labels = options[name]
        if (index, name, gold, len(labels)) != (
            pred["i"], pred["dataset"], pred["gold"], pred["n_options"]
        ):
            raise ValueError(f"Prediction mismatch at index {index}")
        if all(isinstance(pred[k], int) and 0 <= pred[k] < len(labels)
               for k in ("gold", "jev_bare", "jev_enriched")):
            item = dict(question=questions[name], text=text, choices=labels, expected=labels[gold])
            eligible[name].append((item, pred))
    rng = random.Random(20261216)
    result = [row for group in eligible.values() for row in rng.sample(group, 250)]
    rng.shuffle(result)
    scores = {key: sum(pred[key] == pred["gold"] for _, pred in result)
              for key in ("jev_bare", "jev_enriched")}
    return [item for item, _ in result], scores


if __name__ == "__main__":
    base = Path(sys.argv[1])
    manifest = json.loads(Path(__file__).with_name("provenance.json").read_bytes())
    for name, expected in manifest["sources"].items():
        with (base / name).open("rb") as stream:
            if hashlib.file_digest(stream, "sha256").hexdigest() != expected:
                raise ValueError(f"Dataset version mismatch for {name}")
    items, scores = sample(rebuild())
    payload = json.dumps(items).encode()
    if hashlib.sha256(payload).hexdigest() != manifest["workloads"]["public.json"]:
        raise ValueError("Sample differs from the reference workload")
    (base / "public.json").write_bytes(payload)
    for key, correct in scores.items():
        print(f"{key}: {correct}/{len(items)} ({correct / len(items):.1%})")
