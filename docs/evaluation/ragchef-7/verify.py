"""Validate the frozen paired observations. Usage: python3 verify.py [expected_sha256]."""

import argparse
from collections import Counter
import hashlib
import json
from pathlib import Path
import re

REQUIRED = {"negative-cue", "ambiguous-report", "depleted-ingredient", "stop"}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def unique_keys(entries):
    result = {}
    for key, value in entries:
        require(key not in result, f"duplicate JSON key {key!r}")
        result[key] = value
    return result


def fields(value, names, path):
    require(isinstance(value, dict) and value.keys() == set(names.split()),
            f"{path} must have exactly these fields: {names}")


def string(value, path):
    require(isinstance(value, str) and value.strip(), f"{path} must be nonblank text")
    return " ".join(value.casefold().split())


def strings(value, path, allow_empty=False):
    require(isinstance(value, list) and (value or allow_empty), f"invalid array at {path}")
    return [string(item, path) for item in value]


def verify(data):
    fields(data, "version pairs", "root")
    require(type(data["version"]) is int and data["version"] == 1, "expected version 1")
    pairs = data["pairs"]
    require(isinstance(pairs, list) and len(pairs) == 6, "expected six pairs")
    ids, techniques, observations = set(), set(), set()
    tags = Counter()
    for index, pair in enumerate(pairs):
        fields(pair, "id technique recipe activeStep history branches", f"pairs[{index}]")
        name = pair["id"]
        require(isinstance(name, str) and re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", name)
                and name not in ids, f"invalid or repeated slug: {name!r}")
        ids.add(name)
        techniques.add(string(pair["technique"], f"{name}.technique"))
        recipe = pair["recipe"]
        fields(recipe, "title ingredients steps", f"{name}.recipe")
        string(recipe["title"], f"{name}.title")
        strings(recipe["ingredients"], f"{name}.ingredients")
        steps = strings(recipe["steps"], f"{name}.steps")
        active = pair["activeStep"]
        require(type(active) is int and 1 <= active <= len(steps), f"{name}: invalid activeStep")
        valid_ids = {f"S{i}" for i in range(1, len(steps) + 1)}
        history = pair["history"]
        require(isinstance(history, list) and len(history) == 2, f"{name}: expected two turns")
        for turn, role in zip(history, ("user", "assistant")):
            fields(turn, "role content", f"{name}.history")
            require(turn["role"] == role, f"{name}: expected {role} turn")
            string(turn["content"], f"{name}.{role}")
        branches = pair["branches"]
        require(isinstance(branches, list) and len(branches) == 2, f"{name}: expected two branches")
        actions = set()
        for offset, branch in enumerate(branches):
            path = f"{name}.branches[{offset}]"
            fields(branch, "observation expectedAction forbiddenAction stepIds tags", path)
            observation = string(branch["observation"], f"{path}.observation")
            require(observation not in observations, f"{path}: repeated observation")
            observations.add(observation)
            action = string(branch["expectedAction"], f"{path}.expectedAction")
            forbidden = string(branch["forbiddenAction"], f"{path}.forbiddenAction")
            require(action != forbidden and action not in actions, f"{path}: conflicting or repeated action")
            actions.add(action)
            citations = branch["stepIds"]
            strings(citations, f"{path}.stepIds")
            require(len(set(citations)) == len(citations) and set(citations) <= valid_ids
                    and f"S{active}" in citations, f"{path}: invalid citations or missing active step S{active}")
            labels = branch["tags"]
            strings(labels, f"{path}.tags", allow_empty=True)
            require(len(set(labels)) == len(labels) and set(labels) <= REQUIRED, f"{path}: invalid tags")
            tags.update(labels)
    require(len(techniques) >= 3, "expected at least three techniques")
    require(REQUIRED <= tags.keys(), f"missing tags: {sorted(REQUIRED - tags.keys())}")
    print(f"pairs={len(ids)} observations={len(observations)} techniques={len(techniques)}")
    print(" ".join(f"{tag}={tags[tag]}" for tag in sorted(REQUIRED)))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("expected_sha256", nargs="?")
    args = parser.parse_args()
    try:
        raw = Path(__file__).resolve().with_name("cases.json").read_bytes()
        digest = hashlib.sha256(raw).hexdigest()
        print(f"sha256={digest}")
        if args.expected_sha256 is not None:
            require(digest == args.expected_sha256.lower(), "SHA-256 mismatch")
        verify(json.loads(raw.decode("utf-8"), object_pairs_hook=unique_keys))
    except (ValueError, OSError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
