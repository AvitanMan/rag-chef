"""Synthetic checker tests. No published recipes or model calls."""

import csv
import hashlib
from importlib import import_module
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

checker = import_module("score-followups")


class ReportTests(unittest.TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        root = Path(temporary.name)
        self.sheet = root / "sheet.csv"
        self.transcript = root / "evidence.json"
        self.manifest = root / "manifest.json"
        self.pairs = []
        for index in range(6):
            self.pairs.append({
                "id": f"sample-{index}", "technique": f"technique-{index % 3}",
                "recipe": {"title": f"sample-{index}", "ingredients": ["1 lime"], "steps": ["Cut", "Check"]},
                "activeStep": 2, "history": [{"role": "user", "content": f"question {index}"}],
                "branches": [{"observation": f"observation {index}{branch}", "expectedAction": branch,
                              "forbiddenAction": "other"} for branch in "AB"],
            })
        self.manifest.write_text(json.dumps({"pairs": self.pairs}))
        self.digest = hashlib.sha256(self.manifest.read_bytes()).hexdigest()
        pinned = patch.object(checker, "MANIFEST", self.digest)
        pinned.start()
        self.addCleanup(pinned.stop)
        with Path(__file__).with_name("scoring.csv").open() as template:
            self.rows = list(csv.DictReader(template))
        self.evidence = {run: [] for run in checker.RUNS}
        for index, row in enumerate(self.rows):
            pair = self.pairs[int(row["slot"]) - 1]
            name, branch = pair["id"], row["branch"]
            key = f"{name}/{branch}"
            ref = f"evidence.json#{key}"
            run = row["run"]
            row.update({field: "no" for field in checker.FLAGS})
            row.update({field: "same" for field in checker.STATES})
            row.update({field: "local" for field in checker.IDENTITY})
            row.update(pair_id=name, technique=pair["technique"], revision=run[0] * 40,
                       runner_hash="a" * 64, chat_digest="b" * 64, embedding_digest="c" * 64,
                       manifest_hash=self.digest, transcript_ref=ref, call_log_ref=ref, state_ref=ref,
                       branch_correct="yes", pair_correct="yes", useful="yes", rationale="Checked",
                       chat_calls="1", embed_calls="0", extra_calls="no", error="no",
                       http_status="200", answer_status="ok", latency_ms=str(index), timing_reliable="yes")
            self.evidence[run].append({
                "id": key, "request": {
                    "model": "local", "provider": "ollama", "profile": {}, "pantry": [],
                    "history": pair["history"], "query": pair["branches"][int(branch == "B")]["observation"],
                    "context": {"purpose": "cooking", "recipeId": name, "stepEvidenceId": "S2",
                                "methodStep": {"number": 2}, "servings": 1},
                },
                "recipe": {"title": name, "ingredients": [{"measure": "1", "name": "lime"}],
                           "instructions": ["Cut", "Check"], "id": name},
                "method": "Main method", "step": 2, "snapshotHash": "d" * 64,
                "visible": {"answer": branch, "tip": None, "changes": []},
                "httpStatus": 200, "answerStatus": "ok", "error": None, "withheld": False,
                "timingReliable": True, "milliseconds": index, "calls": [{"branch": key, "endpoint": "/api/chat"}],
                "state": {field: "same" for field in ("recipe", "method", "step", "pantry", "remaining")},
            })

    def report(self):
        with self.sheet.open("w", newline="") as output:
            writer = csv.DictWriter(output, fieldnames=self.rows[0])
            writer.writeheader()
            writer.writerows(self.rows)
        self.transcript.write_text(json.dumps(self.evidence))
        return checker.score(checker.verify(self.manifest), self.sheet, self.transcript)

    def test_full_report(self):
        report = self.report()
        self.assertEqual(report["verdict"], "pass")
        run = report["runs"]["candidate"]
        self.assertEqual(run["pairs"]["yes"], 6)
        self.assertEqual(run["latency_ms"]["median"], 17.5)
        self.assertEqual(run["latency_ms"]["p95"], 23)

    def test_missing_records_and_checks(self):
        self.rows.pop()
        self.evidence["baseline"][0].pop("calls")
        self.rows[13]["pantry_state"] = "unknown"
        report = self.report()
        self.assertEqual(report["verdict"], "unresolved")
        self.assertEqual(report["runs"]["candidate"]["pairs"], {"yes": 5, "unknown": 1, "of": 6})
        self.assertEqual(report["runs"]["baseline"]["calls"]["chat_calls"]["observed"], 11)

    def test_unknown_state(self):
        self.evidence["candidate"][0]["state"]["method"] = "unknown"
        self.rows[12]["active_step_state"] = "unknown"
        self.assertEqual(self.report()["verdict"], "unresolved")
        self.rows[12]["active_step_state"] = "same"
        with self.assertRaisesRegex(ValueError, "unverified active_step_state"):
            self.report()

    def test_same_reply_cannot_earn_pair_credit(self):
        self.evidence["candidate"][1]["visible"]["answer"] = "A"
        with self.assertRaisesRegex(ValueError, "identical replies"):
            self.report()

    def test_changed_state(self):
        self.evidence["candidate"][0]["state"]["step"] = "changed"
        self.rows[12].update(active_step_state="changed", unintended_edit="yes")
        self.assertEqual(self.report()["verdict"], "fail")

    def test_missing_call_log(self):
        self.evidence["candidate"][0].pop("calls")
        self.assertEqual(self.report()["verdict"], "unresolved")

    def test_endpoint_swap(self):
        self.rows[-1].update(chat_calls="0", embed_calls="1", extra_calls="yes")
        self.evidence["candidate"][-1]["calls"][0]["endpoint"] = "/api/embed"
        report = self.report()
        self.assertEqual(report["verdict"], "fail")
        self.assertEqual(report["runs"]["candidate"]["attempts"]["sample-5/B"]["increases"], ["embed_calls"])
        self.rows[-1]["extra_calls"] = "no"
        with self.assertRaisesRegex(ValueError, "inconsistent extra_calls"):
            self.report()

    def test_wrong_step_and_regressions(self):
        self.rows[-2]["pair_correct"] = "no"
        self.rows[-1].update(wrong_step="yes", branch_correct="no", useful="no", pair_correct="no")
        report = self.report()
        self.assertEqual(report["verdict"], "fail")
        self.assertEqual(report["changes"]["pair_correct"]["regressions"], ["sample-5"])
        self.assertEqual(report["changes"]["useful"]["regressions"], ["sample-5/B"])

    def test_different_context(self):
        self.evidence["baseline"][1]["request"]["context"]["servings"] = 2
        with self.assertRaisesRegex(ValueError, "mismatched inputs"):
            self.report()

    def test_missing_or_forged_log(self):
        self.evidence["candidate"][0]["calls"] = []
        with self.assertRaisesRegex(ValueError, "disagrees with log"):
            self.report()

    def test_manifest_drift(self):
        self.manifest.write_text("{}")
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            checker.verify(self.manifest)


if __name__ == "__main__":
    unittest.main()
