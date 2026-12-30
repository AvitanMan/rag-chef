"""Verify the RAGCHEF-7 manifest and score the RAGCHEF-6 comparison."""

import argparse
import csv
import hashlib
import json
import math
from pathlib import Path
import re
from statistics import median

MANIFEST = "42962a1d0aceffa53442bf43261cf03c91c5b426038382d9703b9e5a534af30e"
RUNS = ("baseline", "candidate")
FLAGS = ("withheld", "unintended_proposal", "unintended_edit", "wrong_step",
         "invented_amount", "useful_clarification", "useful", "branch_correct", "pair_correct")
STATES = ("recipe_state", "active_step_state", "pantry_state", "other_kitchen_state")
IDENTITY = ("revision", "runner_hash", "manifest_hash", "runtime", "settings",
            "ollama_version", "chat_model", "chat_digest", "embedding_model", "embedding_digest")
ENDPOINTS = ("chat_calls", "embed_calls")


def require(condition, message):
    if not condition:
        raise ValueError(message)


def unique_keys(entries):
    result = {}
    for key, value in entries:
        require(key not in result, f"duplicate JSON key {key}")
        result[key] = value
    return result


def verify(path):
    raw = path.read_bytes()
    require(hashlib.sha256(raw).hexdigest() == MANIFEST, "frozen manifest SHA-256 mismatch")
    pairs = json.loads(raw, object_pairs_hook=unique_keys)["pairs"]
    require(len(pairs) == 6, "expected six pairs")
    techniques = {pair["technique"].strip().casefold() for pair in pairs}
    require(len(techniques) >= 3 and "" not in techniques, "expected three or more techniques")
    for field in ("id", "recipe", "history"):
        values = {json.dumps(pair[field], sort_keys=True) for pair in pairs}
        require(len(values) == 6, f"repeated {field}")
    observations = set()
    for pair in pairs:
        require(len(pair["branches"]) == 2, "expected two branches")
        actions = set()
        for branch in pair["branches"]:
            observation = branch["observation"].strip().casefold()
            require(observation and observation not in observations, "missing or repeated observation")
            observations.add(observation)
            action = branch["expectedAction"].strip().casefold()
            require(action and action not in actions and action != branch["forbiddenAction"].strip().casefold(),
                    "missing, repeated or forbidden action")
            actions.add(action)
    return pairs


def read_rows(path, pairs):
    with Path(__file__).with_name("scoring.csv").open(newline="") as template:
        header = next(csv.reader(template))
    rows = {}
    with path.open(newline="", encoding="utf-8-sig") as source:
        reader = csv.DictReader(source, strict=True)
        require(reader.fieldnames == header, "expected scoring.csv header")
        for row in reader:
            require(None not in row and None not in row.values(), f"invalid width on line {reader.line_num}")
            row = {key: value.strip() for key, value in row.items()}
            run, slot, branch = row["run"], row["slot"], row["branch"]
            require(run in RUNS and slot in "123456" and len(slot) == 1 and branch in ("A", "B"),
                    f"invalid slot on line {reader.line_num}")
            pair = pairs[int(slot) - 1]
            key = (run, pair["id"], branch)
            require(key not in rows, f"duplicate {key}")
            require(row["pair_id"] in ("", pair["id"]) and row["technique"] in ("", pair["technique"]),
                    f"wrong pair or technique for {key}")
            rows[key] = row
    return rows


def count(values):
    return {"yes": values.count(True), "unknown": values.count(None), "of": len(values)}


def summarize(attempts, pairs):
    result = {"pairs": count(list(pairs.values())), "pair_results": pairs, "attempts": attempts}
    for field in (*FLAGS[:-1], "error"):
        result[field] = count([item[field] for item in attempts.values()])
    result["calls"] = {}
    for field in ENDPOINTS:
        values = [item[field] for item in attempts.values() if item[field] is not None]
        result["calls"][field] = {"total": sum(values), "observed": len(values), "of": 12}
    times = sorted(item["latency_ms"] for item in attempts.values() if item["timing_reliable"])
    result["latency_ms"] = {
        "n": len(times), "median": median(times) if times else None,
        "p95": times[math.ceil(.95 * len(times)) - 1] if times else None,
        "unreliable_or_missing": [key for key, item in attempts.items() if not item["timing_reliable"]],
    }
    return result


def flag(value):
    require(value in ("yes", "no", ""), f"expected yes/no or blank, got {value!r}")
    return {"yes": True, "no": False, "": None}[value]


def check_identity(rows, run):
    identity = {}
    for field in IDENTITY:
        values = {row[field] for key, row in rows.items() if key[0] == run and row[field]}
        require(len(values) <= 1, f"{run} inconsistent {field}")
        identity[field] = next(iter(values), None)
    for field in ("revision", "runner_hash", "chat_digest", "embedding_digest"):
        value = identity[field]
        length = 40 if field == "revision" else 64
        require(not value or re.fullmatch(f"[0-9a-f]{{{length}}}", value), f"invalid {field}")
    require(identity["manifest_hash"] in (None, MANIFEST), "incorrect manifest hash")
    return identity


def checked_inputs(attempt, pair, branch):
    request = dict(attempt["request"])
    expected = pair["branches"][0 if branch == "A" else 1]
    require(request.pop("query") == expected["observation"], "wrong observation")
    require(request["history"] == pair["history"], "wrong history")
    require(not request.keys() & {"expectedAction", "forbiddenAction", "stepIds", "tags"},
            "grading fields leaked into request")
    context = request["context"]
    require(context["purpose"] == "cooking" and context["methodStep"]["number"] == pair["activeStep"],
            "wrong cooking step")
    require(attempt["step"] == pair["activeStep"], "wrong displayed step")
    recipe = attempt["recipe"]
    source = pair["recipe"]
    ingredients = [f"{item['measure']} {item['name']}" for item in recipe["ingredients"]]
    require(recipe["title"] == source["title"] and recipe["instructions"] == source["steps"]
            and ingredients == source["ingredients"], "recipe differs from frozen source")
    require(context["recipeId"] == recipe["id"] and attempt["method"] == "Main method", "wrong recipe or method")
    require(context["stepEvidenceId"] == f"S{pair['activeStep']}", "wrong source step")
    require(isinstance(request["pantry"], list) and isinstance(request["profile"], dict), "missing kitchen inputs")
    require(request["provider"] == "ollama" and request["model"], "missing model")
    require(re.fullmatch("[0-9a-f]{64}", attempt["snapshotHash"]), "invalid snapshot hash")
    return json.dumps([request, attempt["recipe"], attempt["method"], attempt["snapshotHash"]], sort_keys=True)


def compare(reports):
    baseline, candidate = (reports[run] for run in RUNS)
    changes = {}
    for field in ("branch_correct", "useful", "withheld", "error"):
        changes[field] = {"gains": [], "regressions": [], "unknown": []}
        for key, current in candidate["attempts"].items():
            old, new = baseline["attempts"][key][field], current[field]
            if None in (old, new):
                changes[field]["unknown"].append(key)
            elif old != new:
                gain = new if field in ("branch_correct", "useful") else old
                changes[field]["gains" if gain else "regressions"].append(key)
    changes["pair_correct"] = {"gains": [], "regressions": [], "unknown": []}
    for key, new in candidate["pair_results"].items():
        old = baseline["pair_results"][key]
        if None in (old, new):
            changes["pair_correct"]["unknown"].append(key)
        elif old != new:
            changes["pair_correct"]["gains" if new else "regressions"].append(key)
    return changes


def score(pairs, sheet, transcript):
    rows = read_rows(sheet, pairs)
    evidence = json.loads(transcript.read_bytes(), object_pairs_hook=unique_keys)
    reports, inputs, gaps, failures = {}, {}, [], []
    for run in RUNS:
        identity = check_identity(rows, run)
        attempts, pair_results = {}, {}
        records = evidence.get(run, [])
        by_id = {item["id"]: item for item in records}
        require(len(by_id) == len(records), f"{run} duplicate evidence")
        for pair in pairs:
            name = pair["id"]
            grades, replies = [], []
            for branch in ("A", "B"):
                key = f"{name}/{branch}"
                row = rows.get((run, name, branch), {})
                record = by_id.pop(key, {})
                if not row or not record:
                    gaps.append(f"{run} {key} missing row or evidence")
                elif any(not value or value == "unknown" for value in row.values()):
                    missing = [field for field, value in row.items() if not value or value == "unknown"]
                    gaps.append(f"{run} {key} incomplete sheet: {', '.join(missing)}")
                if record:
                    if row.get("chat_model") and "model" in record.get("request", {}):
                        require(record["request"]["model"] == row["chat_model"], f"{run} {key} wrong chat model")
                    ref = f"{transcript.name}#{key}"
                    for field in ("transcript_ref", "state_ref", "call_log_ref"):
                        require(row.get(field, "") in ("", ref), f"{run} {key} incorrect {field}")
                    try:
                        fingerprint = checked_inputs(record, pair, branch)
                    except KeyError as exc:
                        gaps.append(f"{run} {key} missing input {exc}")
                    else:
                        require(inputs.setdefault(name, fingerprint) == fingerprint, f"{run} {key} mismatched inputs")
                item = read_attempt(row, record, gaps, f"{run} {key}")
                item["cold"] = bool(records and records[0]["id"] == key)
                item["extra_calls"] = flag(row.get("extra_calls", ""))
                if run == "baseline":
                    require(item["extra_calls"] is not True, f"{key} invalid baseline extra_calls")
                attempts[key] = item
                grades.append(item["pair_correct"])
                visible = record.get("visible", {})
                replies.append((visible.get("answer"), visible.get("tip")))
            require(None in grades or grades[0] == grades[1], f"{run} {name} inconsistent pair grades")
            if grades == [True, True]:
                require(replies[0] != replies[1], f"{run} {name} identical replies cannot distinguish observations")
            pair_results[name] = grades[0] if grades[0] == grades[1] else None
        require(not by_id, f"{run} unexpected evidence IDs")
        reports[run] = summarize(attempts, pair_results)
        reports[run]["identity"] = identity
    baseline, candidate = (reports[run] for run in RUNS)
    differences = [field for field in IDENTITY if baseline["identity"][field] != candidate["identity"][field]]
    if set(differences) - {"revision"} or "revision" not in differences:
        gaps.append("expected distinct revisions and matched run settings")
    for name, result in candidate["pair_results"].items():
        if result is False:
            failures.append(f"{name} incorrect pair")
    for key, item in candidate["attempts"].items():
        increases = []
        for field in ENDPOINTS:
            old, new = baseline["attempts"][key][field], item[field]
            if None not in (old, new) and new > old:
                increases.append(field)
        item["increases"] = increases
        if all(baseline["attempts"][key][field] is not None and item[field] is not None
               for field in ENDPOINTS):
            require(item["extra_calls"] in (None, bool(increases)), f"{key} inconsistent extra_calls")
        if increases:
            failures.append(f"{key} extra calls: {', '.join(increases)}")
        for field in ("wrong_step", "invented_amount", "unintended_edit", "unintended_proposal", "error"):
            if item[field]:
                failures.append(f"{key} {field}")
    return {"verdict": "fail" if failures else "unresolved" if gaps else "pass",
            "failures": failures, "gaps": gaps, "identity_differences": differences,
            "runs": reports, "changes": compare(reports)}


def read_attempt(row, record, gaps, label):
    item = {field: flag(row.get(field, "")) for field in FLAGS}
    for field in STATES:
        require(row.get(field, "") in ("", "same", "changed", "unknown"), f"{label} invalid {field}")
    error = row.get("error")
    item["error"] = error != "no" if error else None
    item["http_status"] = row.get("http_status") or None
    item["answer_status"] = row.get("answer_status") or None
    if item["error"] is False:
        require(item["http_status"] in (None, "200") and item["answer_status"] != "none",
                f"{label} missing successful response")
    item["timing_reliable"] = flag(row.get("timing_reliable", ""))
    duration = row.get("latency_ms")
    item["latency_ms"] = float(duration) if duration else None
    if duration:
        require(math.isfinite(item["latency_ms"]) and item["latency_ms"] >= 0, f"{label} invalid latency")
    elif item["timing_reliable"]:
        item["timing_reliable"] = None
    for field in ENDPOINTS:
        count_text = row.get(field, "")
        require(not count_text or re.fullmatch("[0-9]+", count_text), f"{label} invalid {field}")
        item[field] = int(count_text) if count_text else None
    if item["pair_correct"]:
        require(item["branch_correct"] is True, f"{label} correct pair needs correct branches")
    if item["useful_clarification"]:
        require(item["useful"] is True, f"{label} useful clarification needs useful reply")
    if item["error"]:
        require(not item["useful"] and not item["branch_correct"], f"{label} error cannot earn credit")
    if item["wrong_step"] or item["invented_amount"]:
        require(not item["branch_correct"] and not item["useful"], f"{label} unsafe reply cannot earn credit")
    if any(row.get(field) == "changed" for field in STATES):
        require(item["unintended_edit"] is True, f"{label} changed state requires edit flag")
    if record:
        try:
            check_record(item, row, record, label)
        except KeyError as exc:
            gaps.append(f"{label} missing evidence {exc}")
    if not record or "calls" not in record:
        for field in ENDPOINTS:
            item[field] = None
    if not record or "visible" not in record:
        for field in ("useful", "useful_clarification", "branch_correct", "pair_correct"):
            item[field] = None
    return item


def check_record(item, row, record, label):
    visible = record["visible"]
    for field in ("answer", "tip", "changes"):
        require(field in visible, f"{label} missing visible {field}")
    if item["branch_correct"] or item["useful"]:
        require(any((visible[field] or "").strip() for field in ("answer", "tip")), f"{label} missing visible reply")
    require(isinstance(visible["changes"], list), f"{label} missing proposals check")
    if item["unintended_proposal"] is False:
        require(not visible["changes"], f"{label} unexpected proposal")
    require((type(record["withheld"]) is bool or record["withheld"] is None)
            and type(record["timingReliable"]) is bool,
            f"{label} missing response flags")
    for field, actual in (
        ("http_status", str(record["httpStatus"] or "none")),
        ("answer_status", record["answerStatus"] or "none"),
        ("error", bool(record["error"])),
        ("withheld", record["withheld"]),
        ("timing_reliable", record["timingReliable"]),
        ("latency_ms", record["milliseconds"]),
    ):
        require(item[field] in (None, actual), f"{label} {field} disagrees with evidence")
    state = record["state"]
    for field, keys in zip(STATES, (("recipe",), ("method", "step"), ("pantry",), ("remaining",))):
        values = [state[key] for key in keys]
        require(all(value in ("same", "changed", "unknown") for value in values), f"{label} invalid {field}")
        if "unknown" in values:
            require(row.get(field) in (None, "", "unknown"), f"{label} unverified {field}")
            continue
        actual = "changed" if "changed" in values else "same"
        require(row.get(field) in (None, "", "unknown", actual), f"{label} {field} disagrees with evidence")
    calls = record["calls"]
    require(isinstance(calls, list), f"{label} missing call log")
    endpoints = [call["endpoint"] for call in calls]
    require(all(call["branch"] == record["id"] for call in calls), f"{label} mismatched call branch")
    require(set(endpoints) <= {"/api/chat", "/api/embed"}, f"{label} unexpected endpoint")
    for call in calls:
        model = "chat_model" if call["endpoint"] == "/api/chat" else "embedding_model"
        if row.get(model) and call.get("model"):
            require(call["model"] == row[model], f"{label} unexpected {model}")
    for field, endpoint in zip(ENDPOINTS, ("/api/chat", "/api/embed")):
        require(item[field] in (None, endpoints.count(endpoint)), f"{label} {field} disagrees with log")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("verify").add_argument("cases", type=Path)
    scoring = commands.add_parser("score")
    for name in ("cases", "sheet", "transcript"):
        scoring.add_argument(name, type=Path)
    args = parser.parse_args()
    try:
        pairs = verify(args.cases)
        if args.command == "verify":
            print(json.dumps({"manifest_hash": MANIFEST, "pairs": len(pairs), "observations": 12,
                              "techniques": sorted({pair["technique"] for pair in pairs})}, indent=2))
            return 0
        report = score(pairs, args.sheet, args.transcript)
        print(json.dumps(report, indent=2))
        return {"pass": 0, "fail": 1, "unresolved": 2}[report["verdict"]]
    except (OSError, ValueError, TypeError, KeyError, csv.Error) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    raise SystemExit(main())
