"""Build static packages using SOY's canonical public projection. No database access."""
import argparse
import hashlib
import json
import sys
from pathlib import Path

WORD_FIELDS = set("word_id level hanzi pinyin meaning_en meaning_ru meaning_tg part_of_speech source_sequence verification_status linguistic_review_status examples_en".split())
EXAMPLE_FIELDS = set("example_zh example_en pinyin translation_ru translation_tg".split())


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode()


def digest(data):
    return hashlib.sha256(data).hexdigest()


def public_word(row):
    if set(row) - WORD_FIELDS:
        raise ValueError("Unexpected public word field")
    result = dict(row)
    if "examples_en" in result:
        result["examples_en"] = [
            {key: value for key, value in example.items() if key in EXAMPLE_FIELDS}
            for example in result["examples_en"]
        ]
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--soy-root", type=Path, required=True)
    parser.add_argument("--output", type=Path, default=Path("public/curriculum/v1"))
    args = parser.parse_args()
    sys.path.insert(0, str(args.soy_root / "tools"))
    from build_pages_staging import project_words
    args.output.mkdir(parents=True, exist_ok=True)
    levels = {}
    for level in range(1, 5):
        source = (args.soy_root / f"app/src/app/data/words/hsk-{level}.json").read_bytes()
        rows = [public_word(row) for row in project_words(str(level), source)]
        data = encode({"schema_version": 1, "level": level, "records": rows})
        (args.output / f"hsk-{level}.json").write_bytes(data)
        levels[str(level)] = {"count": len(rows), "source_sha256": digest(source), "package_sha256": digest(data)}
    manifest = {"schema_version": 1, "source": "SOY-INT tools/build_pages_staging.py project_words; migration 0031 projection", "levels": levels}
    (args.output / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
