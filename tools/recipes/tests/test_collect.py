import copy
import importlib.util
import json
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch
from contextlib import redirect_stdout
from io import StringIO

MODULE = Path(__file__).parents[1] / "collect.py"
spec = importlib.util.spec_from_file_location("collect", MODULE)
c = importlib.util.module_from_spec(spec)
spec.loader.exec_module(c)
URL = "https://en.wikibooks.org/wiki/Cookbook:Test_Rice"
HTML = '''<html><head><link rel="canonical" href="https://en.wikibooks.org/wiki/Cookbook:Test_Rice"></head>
<body><h1 id="firstHeading">Cookbook:Test Rice</h1><div class="mw-parser-output">
<table><tr><th>Servings</th><td>4</td></tr></table><nav>Ignore navigation</nav>
<div class="mw-heading"><h2>Ingredients<span class="mw-editsection">edit</span></h2></div>
<ul><li>1 ½ cups rice</li><li>2 cloves garlic</li><li>Salt to taste</li></ul>
<h2>Procedure</h2><ol><li>Rinse rice.<ol><li>Use cold water.</li><li>Drain.</li></ol></li><li>Cook until tender.</li></ol>
<h2>Notes</h2><ul><li>Not a direction.</li></ul></div></body></html>'''


class CollectorTests(unittest.TestCase):
    def test_recipe_time_is_retained_as_reviewed_source_text_not_a_step_or_an_estimate(self):
        body = HTML.replace('</table>', '<tr><th>Time</th><td>20–25 minutes</td></tr></table>')
        draft = c.extract_recipe(body, URL)["draft"]
        self.assertEqual(draft["sourceNotes"], ["Time: 20–25 minutes"])
        self.assertEqual(draft["instructions"], c.extract_recipe(HTML, URL)["draft"]["instructions"])
        before = c.review_hash(draft)
        draft["sourceNotes"][0] = "Time: 5 minutes"
        self.assertNotEqual(c.review_hash(draft), before)
        statement = "This recipe is ready in ten minutes."
        intro = HTML.replace('<nav>Ignore navigation</nav>', f'<p>{statement}</p>')
        self.assertEqual(c.extract_recipe(intro, URL)["draft"]["sourceNotes"], [statement])

    def test_extract_preserves_order_and_explicit_servings(self):
        result = c.extract_recipe(HTML, URL)
        draft = result["draft"]
        self.assertEqual(draft["title"], "Test Rice")
        self.assertEqual(draft["servings"], 4)
        self.assertEqual(draft["ingredients"][0], {"name": "rice", "measure": "1 ½ cups"})
        self.assertEqual(draft["instructions"], ["Rinse rice. Use cold water. Drain.", "Cook until tender."])
        self.assertTrue(any("Salt to taste" in s for s in result["warnings"]))
        self.assertNotIn("image", draft)

    def test_missing_or_ambiguous_servings_are_not_invented(self):
        for value in ("2–4", "", "a family"):
            result = c.extract_recipe(HTML.replace("<td>4</td>", f"<td>{value}</td>"), URL)
            self.assertNotIn("servings", result["draft"])
            self.assertTrue(result["warnings"])

    def test_fractions_and_unclear_amounts(self):
        self.assertEqual(c.ingredient("1/2 tsp salt")[0], {"name": "salt", "measure": "1/2 tsp"})
        self.assertEqual(c.ingredient("½ cup milk")[0]["measure"], "½ cup")
        self.assertTrue(c.ingredient("1 (400 g) can beans")[1])
        self.assertTrue(c.ingredient("2–3 cups rice")[1])

    def test_source_units_are_kept_with_the_amount(self):
        for measure, name in [
            ("2 lbs", "collard greens"), ("12 fl oz", "oat milk"), ("2 fluid ounces", "cream"),
            ("1 tbsp.", "sunflower oil"), ("2 oz", "frozen broccoli"), ("1 packet", "taco seasoning"),
            ("2 jars", "tomato puree"), ("½ bunch", "mint leaves, chopped"), ("2 bunches", "kale"),
            ("2 bottles", "cider"), ("1 can", "tomatoes"), ("1 head", "romaine lettuce"),
            ("2", "eggs, beaten"), ("2", "red onions"), ("3", "Roma tomatoes"), ("1", "bell pepper"),
            ("1", "bottle gourd"), ("2", "bottle gourds, peeled"), ("1", "can opener"),
            ("1", "head cheese"), ("2", "egg whites"),
        ]:
            with self.subTest(measure=measure, name=name):
                self.assertEqual(c.ingredient(f"{measure} {name}"), ({"name": name, "measure": measure}, False))

    def test_uncertain_source_lines_stay_verbatim_in_the_review(self):
        for line in [
            "2 fl oz (60 ml) beer", "1 cup (150 g) flour", "2 jars (400 g each) tomatoes",
            "1 jar of tomato puree", "1 packet of taco seasoning", "1–2 lbs meat", "1 to 2 packets yeast",
            "1 quart milk", "2 fl. oz. milk", "1 jar salsa or tomato puree", "1 cup plus 2 tbsp flour",
            "2 tins of peeled tomatoes", "1 tin tomato paste", "1 stick butter",
        ]:
            with self.subTest(line=line):
                result = c.extract_recipe(HTML.replace("1 ½ cups rice", line), URL)
                self.assertEqual(result["draft"]["ingredients"][0], {"name": line, "measure": ""})
                self.assertIn(f"Review ingredient amount: {line}", result["warnings"])

    def test_missing_directions_or_content_blocks_extraction(self):
        for body in ("<html>not a recipe</html>", HTML.replace("Procedure", "Notes"), HTML.replace("Ingredients", "Notes"), HTML.replace("<nav>", '<div class="ambox">Rights notice</div><nav>')):
            with self.assertRaises(ValueError):
                c.extract_recipe(body, URL)

    def test_inline_punctuation_and_alternative_methods(self):
        result = c.extract_recipe(HTML.replace("Cook until tender.", "Cook <a>rice</a>, then <a>rest</a>."), URL)
        self.assertEqual(result["draft"]["instructions"][-1], "Cook rice, then rest.")
        with self.assertRaises(ValueError):
            c.extract_recipe(HTML.replace("<h2>Procedure</h2>", "<h2>Procedure</h2><h3>Method 1</h3>"), URL)

    def test_image_caption_inside_a_direction_is_excluded(self):
        body = HTML.replace("Rinse rice.", '<figure><img src="example.jpg"><figcaption>Finished rice photo</figcaption></figure>Rinse rice.')
        result = c.extract_recipe(body, URL)
        self.assertEqual(result["draft"]["instructions"][0], "Rinse rice. Use cold water. Drain.")

    def test_url_allowlist_and_canonicalization(self):
        self.assertEqual(c.canonical_url(URL + "#Ingredients"), URL)
        self.assertEqual(c.canonical_url(URL.replace("_", "%20")), URL)
        for url in ("http://en.wikibooks.org/wiki/Cookbook:Foo", "https://evil.example/wiki/Cookbook:Foo", "https://en.wikibooks.org@evil.example/wiki/Cookbook:Foo", URL + "?x=1", "https://en.wikibooks.org/wiki/Special:Foo", URL + "/%2e%2e/Bad", URL + "%5cBad"):
            with self.assertRaises(ValueError, msg=url):
                c.canonical_url(url)

    def test_read_links_deduplicates_and_caps_input(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "links.txt"
            path.write_text(URL + "\n" + URL + "#anchor\n")
            self.assertEqual(c.read_links(path), [URL])
            path.write_text((URL + "\n") * 21)
            with self.assertRaises(ValueError):
                c.read_links(path)

    def responses(self, pairs):
        self.calls = []
        def fetch(url, **kwargs):
            self.calls.append((url, kwargs))
            status, headers, body = pairs.pop(0)
            return SimpleNamespace(status=status, headers=headers, body=body.encode())
        return fetch

    def test_sequential_fetch_honors_delay_retry_after_and_no_stealth(self):
        now = [0.0]
        def sleep(seconds):
            now[0] += seconds
        fetch = self.responses([(200, {}, "User-agent: *\nCrawl-delay: 3\n"),
            (503, {"Retry-After": "7"}, "wait"), (200, {"Content-Type": "text/html"}, HTML)])
        collector = c.Collector(fetch, sleep, lambda: now[0])
        with self.assertRaises(ValueError):
            collector.collect(URL)
        collector.collect(URL)
        self.assertGreaterEqual(now[0], 10)
        for _, kwargs in self.calls:
            self.assertFalse(kwargs["follow_redirects"])
            self.assertFalse(kwargs["stealthy_headers"])
            self.assertIsNone(kwargs["impersonate"])
            self.assertEqual(kwargs["retries"], 1)

    def test_unsafe_redirect_never_requested(self):
        fetch = self.responses([(200, {}, "User-agent: *\n"), (302, {"Location": "http://127.0.0.1/private"}, "")])
        with self.assertRaises(ValueError):
            c.Collector(fetch, lambda _: None).collect(URL)
        self.assertEqual(len(self.calls), 2)

    def test_robots_and_access_blocks_stop_collection(self):
        for pairs in ([(200, {}, "User-agent: *\nDisallow: /wiki/\n")],
                      [(403, {}, "forbidden")],
                      [(200, {}, "User-agent: *\n"), (429, {}, "rate limited")]):
            fetch = self.responses(pairs)
            with self.assertRaises(c.CollectionBlocked):
                c.Collector(fetch, lambda _: None).collect(URL)

    def test_review_quit_and_skip_never_write_to_app(self):
        for choice, status in (("q", "collected"), ("s", "skipped")):
            report = {"entries": [c.extract_recipe(HTML, URL)]}
            with tempfile.TemporaryDirectory() as folder:
                c.review_entries(report, Path(folder) / "run.json", "http://localhost:3000", ask=lambda _: choice,
                    send=lambda *_: self.fail("Must not import without approval"))
                if choice == "s":
                    c.review_entries(report, Path(folder) / "run.json", "http://localhost:3000", ask=lambda _: self.fail("Skip must persist"),
                        send=lambda *_: self.fail("Must not import a skipped recipe"))
            self.assertEqual(report["entries"][0]["status"], status)

    def test_approval_persists_before_failure_and_retry_does_not_reapprove(self):
        report = {"entries": [c.extract_recipe(HTML, URL)]}
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "run.json"
            def fail(*_):
                self.assertIn("approvedHash", json.loads(path.read_text())["entries"][0])
                raise ValueError("offline")
            c.review_entries(report, path, "http://localhost:3000", ask=lambda _: "a", send=fail)
            c.review_entries(report, path, "http://localhost:3000", ask=lambda _: self.fail("Already approved"),
                send=lambda *_: {"status": "saved", "embedding": "pending"})
            self.assertEqual(report["entries"][0]["status"], "saved")
            c.review_entries(report, path, "http://localhost:3000", embeddings_only=True,
                send=lambda draft, app, only: {"status": "saved", "embedding": "ready" if only else "bad"})
            self.assertEqual(report["entries"][0]["result"]["embedding"], "ready")

    def test_edited_approved_draft_requires_new_review(self):
        entry = c.extract_recipe(HTML, URL)
        entry["approvedHash"] = c.review_hash(entry["draft"])
        entry["status"] = "saved"
        entry["draft"]["instructions"][0] = "Changed direction."
        with tempfile.TemporaryDirectory() as folder:
            c.review_entries({"entries": [entry]}, Path(folder) / "run.json", "http://localhost:3000", ask=lambda _: "q", send=lambda *_: self.fail("Changed draft needs review"))
        self.assertNotIn("approvedHash", entry)

    def test_importer_never_sends_to_remote_app(self):
        with self.assertRaises(ValueError):
            c.send_to_app(c.extract_recipe(HTML, URL)["draft"], "https://example.com")

    def app_response(self, status, value):
        response = StringIO(json.dumps(value))
        response.status = status
        return response

    def test_accepted_import_polls_only_status_and_returns_original_recipe_report(self):
        saved = {"sourceUrl": URL, "status": "saved", "catalogId": "wikibooks:rice", "version": 2, "contentChanged": False, "embedding": "pending"}
        status_path = "/api/admin/catalog/jobs/reviewed-rice"
        replies = [self.app_response(202, {"ok": True, "job": {"status": "queued"}, "statusUrl": status_path}),
                   self.app_response(200, {"ok": True, "job": {"status": "running"}, "statusUrl": status_path}),
                   self.app_response(200, {"ok": True, "job": {"status": "succeeded", "result": {"ok": True, "results": [saved]}}, "statusUrl": status_path})]
        calls = []
        def open_request(req, timeout):
            calls.append((req, timeout))
            return replies.pop(0)
        with patch.object(c.request, "build_opener", return_value=SimpleNamespace(open=open_request)) as builder, patch.object(c.time, "sleep"):
            result = c.send_to_app(c.extract_recipe(HTML, URL)["draft"], "http://localhost:3000", embeddings_only=True)
        self.assertEqual(result, saved)
        self.assertEqual([req.get_method() for req, _ in calls], ["POST", "GET", "GET"])
        self.assertEqual([req.full_url for req, _ in calls[1:]], ["http://localhost:3000" + status_path] * 2)
        self.assertTrue(json.loads(calls[0][0].data)["retryEmbeddingsOnly"])
        self.assertTrue(all(timeout > 0 for _, timeout in calls))
        self.assertTrue(any(isinstance(handler, c.NoRedirect) for handler in builder.call_args.args))

    def test_lost_import_acceptance_retries_exact_payload_and_idempotency_key(self):
        saved = {"status": "saved", "embedding": "ready"}
        calls = []
        def open_request(req, timeout):
            calls.append((req.data, {key.lower(): value for key, value in req.header_items()}))
            if len(calls) == 1:
                raise c.error.URLError("Accepted response lost")
            return self.app_response(202, {"ok": True, "statusUrl": "/api/admin/catalog/jobs/existing-job",
                "job": {"status": "succeeded", "result": {"ok": True, "results": [saved]}}})
        with patch.object(c.request, "build_opener", return_value=SimpleNamespace(open=open_request)), patch.object(c.time, "sleep"):
            self.assertEqual(c.send_to_app(c.extract_recipe(HTML, URL)["draft"], "http://localhost:3000"), saved)
        self.assertEqual(len(calls), 2)
        self.assertEqual(calls[0], calls[1])
        self.assertTrue(calls[0][1]["idempotency-key"])

    def test_import_progress_rejects_unsafe_urls_before_followup_requests(self):
        for status_path in ("https://evil.example/jobs/id", "//evil.example/jobs/id", "/api/admin/catalog/jobs/id?redirect=elsewhere", "/api/admin/catalog/jobs/../private"):
            with self.subTest(status_path=status_path):
                reply = self.app_response(202, {"ok": True, "job": {"status": "queued"}, "statusUrl": status_path})
                calls = []
                def open_request(req, timeout):
                    calls.append(req)
                    return reply
                with patch.object(c.request, "build_opener", return_value=SimpleNamespace(open=open_request)), self.assertRaisesRegex(ValueError, "invalid import progress link"):
                    c.send_to_app(c.extract_recipe(HTML, URL)["draft"], "http://localhost:3000")
                self.assertEqual(len(calls), 1)

    def test_pending_import_has_a_deadline_without_resubmitting(self):
        reply = self.app_response(202, {"ok": True, "job": {"status": "queued"}, "statusUrl": "/api/admin/catalog/jobs/slow-import"})
        calls = []
        def open_request(req, timeout):
            calls.append(req)
            return reply
        with patch.object(c.request, "build_opener", return_value=SimpleNamespace(open=open_request)), patch.object(c.time, "monotonic", side_effect=[0, 301]), self.assertRaisesRegex(ValueError, "still pending"):
            c.send_to_app(c.extract_recipe(HTML, URL)["draft"], "http://localhost:3000")
        self.assertEqual(len(calls), 1)

    def test_resume_and_embedding_retry_never_start_a_collector(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "run.json"
            c.save_report(path, {"schemaVersion": 1, "entries": [c.extract_recipe(HTML, URL)]})
            for flag in ("--resume", "--retry-embeddings"):
                with patch.object(c, "Collector", side_effect=AssertionError("Must not fetch")), patch.object(c, "review_entries") as review, redirect_stdout(StringIO()):
                    self.assertEqual(c.main([flag, str(path)]), 0)
                    review.assert_called_once()

    def test_interrupted_review_preserves_unapproved_draft(self):
        report = {"entries": [c.extract_recipe(HTML, URL)]}
        def interrupted(_):
            raise KeyboardInterrupt()
        with tempfile.TemporaryDirectory() as folder, redirect_stdout(StringIO()):
            path = Path(folder) / "run.json"
            c.review_entries(report, path, "http://localhost:3000", ask=interrupted, send=lambda *_: self.fail("Must not import"))
            self.assertEqual(json.loads(path.read_text())["entries"][0]["status"], "collected")
            self.assertNotIn("approvedHash", report["entries"][0])

    def test_failed_embedding_retry_never_becomes_an_automatic_recipe_overwrite(self):
        entry = c.extract_recipe(HTML, URL)
        entry.update({"status": "saved", "approvedHash": c.review_hash(entry["draft"]), "result": {"status": "saved", "embedding": "pending"}})
        report = {"entries": [entry]}
        with tempfile.TemporaryDirectory() as folder, redirect_stdout(StringIO()):
            path = Path(folder) / "run.json"
            c.review_entries(report, path, "http://localhost:3000", embeddings_only=True,
                send=lambda *_: {"status": "failed", "error": "Saved content changed"})
            self.assertEqual(entry["status"], "saved")
            self.assertEqual(entry["result"]["status"], "saved")
            self.assertIn("embeddingRetryError", entry)
            c.review_entries(report, path, "http://localhost:3000", send=lambda *_: self.fail("Must not overwrite"))


if __name__ == "__main__":
    unittest.main()
