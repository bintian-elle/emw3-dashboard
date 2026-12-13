import importlib.util
import json
from pathlib import Path
import tempfile
from threading import Barrier, Event, Lock
import unittest
from unittest.mock import patch


spec = importlib.util.spec_from_file_location("ai_video", Path(__file__).with_name("ai-video.py"))
worker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(worker)


class ParallelBatchTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.workdir = Path(folder.name)
        self.job = {"project_slug": "test-project", "payload": {
            "project_name": "Test project", "batch_id": "batch", "run_id": "run",
            "rule_version": "1", "mode": "script", "include_storyboard": False,
            "items": [{"item_id": str(number), "selected_elements": []} for number in range(1, 5)],
            "output_count": 4, "rules": {
                "active_constraints": [],
                "variables": [{"dimension": "MKT", "code": code} for code in ("DE", "NL")],
            },
        }}

    def run_batch(self, infer, update):
        with (
            patch.object(worker, "infer", infer),
            patch.object(worker, "update", update),
            patch.object(worker, "prepare_combination", side_effect=lambda item, _: ({"MKT": "DE"}, item)),
            patch.object(worker, "google_trends", return_value={}) as trends,
            patch.object(worker, "combination_elements", return_value=[]),
            patch.object(worker, "audit_artifacts", return_value=[]),
        ):
            worker.run_job(self.job, self.workdir)
            trends.assert_called_once_with("DE")

    def test_capabilities_are_scoped_by_stage_and_platform(self):
        self.assertIn("# TikTok Strategist", worker.agent_prompt("script", platform="TT"))
        self.assertNotIn("# TikTok Strategist", worker.agent_prompt("script", platform="IG"))
        self.assertIn("# Short-Video Editing Coach", worker.agent_prompt("storyboard"))
        self.assertNotIn("# Short-Video Editing Coach", worker.agent_prompt("audit"))

    def test_creative_plan_combines_multiple_pains_without_cartesian_rejection(self):
        item = {
            "item_id": "one",
            "selected_elements": [{"dimension_code": "MKT", "value_code": "DE"}],
            "reference_elements": [
                {"dimension_code": "PAIN", "value_code": "VIS"},
                {"dimension_code": "PAIN", "value_code": "LOST"},
            ],
            "creative_direction": {"title": "Commute", "brief": "Connect the two concerns."},
        }
        payload = self.job["payload"]
        payload.update(creative_plan=True, items=[item], output_count=1, rule_version="1", selected_elements=[])
        payload["rules"]["dimensions"] = [
            {"code": "MKT", "layer": "strategy", "label": ["Market", "市场"]},
            {"code": "PAIN", "layer": "strategy", "label": ["Pain", "痛点"]},
        ]
        payload["rules"]["variables"] = [
            {"dimension": axis, "code": code, "label": code, "status": "enabled"}
            for axis, code in (("MKT", "DE"), ("PAIN", "VIS"), ("PAIN", "LOST"))
        ]
        artifact = {"title": ["Commute", "通勤"], "copy": {}, "rationale": {}}
        with (
            patch.object(worker, "infer", return_value=artifact) as model,
            patch.object(worker, "update") as update,
            patch.object(worker, "google_trends") as trends,
            patch.object(worker, "audit_artifacts", return_value=[]),
        ):
            worker.run_job(self.job, self.workdir)
        trends.assert_not_called()
        context = model.call_args.args[3]
        self.assertEqual(context["target_language"], "de")
        self.assertEqual(context["items"][0]["reference_elements"], item["reference_elements"])
        self.assertEqual(update.call_args.args[1], "completed")
        saved = update.call_args.kwargs["result"]["scripts"][0]
        self.assertEqual([element["code"] for element in saved["combination"] if element["key"] == "PAIN"], ["VIS", "LOST"])

    def test_payload_must_match_queue_project_and_output_contract(self):
        self.job["payload"]["project_id"] = "different-project"
        with self.assertRaisesRegex(ValueError, "invalid_request"):
            worker.run_job(self.job, self.workdir)
        self.job["payload"]["project_id"] = self.job["project_slug"]
        self.job["payload"]["output_contract"] = "unsupported-format"
        with self.assertRaisesRegex(ValueError, "invalid_request"):
            worker.run_job(self.job, self.workdir)

    def test_brand_brief_routes_by_project_and_requires_sources(self):
        bridge = self.workdir / "bridge.ts"
        bridge.touch()
        result = {"status": "available", "assistant": "Project assistant", "notes": ["Audience"], "sources": ["README.md"]}
        with patch.object(worker.subprocess, "run") as run:
            run.return_value.stdout = json.dumps(result)
            brief = worker.consult_project_brand(bridge, self.job["project_slug"], self.job["payload"])
            request = json.loads(run.call_args.kwargs["input"])
            self.assertEqual(request["project"], self.job["project_slug"])
            self.assertEqual(request["scope"], "video-brief")
            self.assertEqual(brief["sources"], ["README.md"])
            run.return_value.stdout = json.dumps({**result, "sources": []})
            self.assertIsNone(worker.consult_project_brand(bridge, self.job["project_slug"], self.job["payload"]))

    def test_two_items_overlap_and_results_follow_submission_order(self):
        pair = Barrier(2, timeout=5)
        second_done = Event()
        lock = Lock()
        active = peak = 0
        events = []

        def infer(job, folder, prompt, context, schema):
            nonlocal active, peak
            self.assertEqual(context["rules"]["variables"], [{"dimension": "MKT", "code": "DE"}])
            number = context["items"][0]["item_id"]
            with lock:
                active += 1
                peak = max(peak, active)
            try:
                if number in ("1", "2"):
                    pair.wait()
                if number == "1":
                    self.assertTrue(second_done.wait(5))
                if number == "3":
                    raise ValueError("prohibited_terms")
                return {"title": [number, number], "copy": {}, "rationale": {}}
            finally:
                with lock:
                    active -= 1

        def update(job, stage, count, **kwargs):
            events.append((stage, count, kwargs))
            if stage == "item_done" and kwargs["item_no"] == 2:
                second_done.set()

        self.run_batch(infer, update)
        self.assertEqual(peak, 2)
        progress = [count for _, count, _ in events]
        self.assertEqual(progress, sorted(progress))
        finished = [(stage, count, event["item_no"]) for stage, count, event in events
                    if stage in ("item_done", "item_rejected")]
        self.assertEqual([count for _, count, _ in finished], [1, 2, 3, 4])
        self.assertEqual(finished[0], ("item_done", 1, 2))
        self.assertEqual([script["id"] for script in events[-1][2]["result"]["scripts"]],
                         ["batch-1", "batch-2", "batch-4"])

    def test_cancelling_batch_stops_both_inflight_items(self):
        pair = Barrier(2, timeout=5)
        observed_stop = Event()
        calls = []
        stages = []

        def infer(job, folder, prompt, context, schema):
            number = context["items"][0]["item_id"]
            calls.append(number)
            pair.wait()
            if number == "1":
                raise worker.JobCancelled()
            if job["stop"].wait(5):
                observed_stop.set()
                raise worker.JobCancelled()
            self.fail("The other combination did not receive the stop signal")

        def update(job, stage, count, **kwargs):
            stages.append(stage)

        with self.assertRaises(worker.JobCancelled):
            self.run_batch(infer, update)
        self.assertEqual(set(calls), {"1", "2"})
        self.assertTrue(observed_stop.is_set())
        self.assertNotIn("saving", stages)


if __name__ == "__main__":
    unittest.main()
