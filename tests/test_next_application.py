"""Tests for tools/next_application.py - the auto-apply routine's job picker.

The routine drafts one application per run for the best-ranked job that has
none yet. These pin what "has none yet" means (tracker row, existing CV file,
or a mark from an earlier run), the vetoes carried over from /rank, and the
ordering.
"""
import json
import subprocess
import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

REPO = Path(__file__).resolve().parent.parent
TOOL = REPO / "tools" / "next_application.py"

TODAY = "2026-10-13"
HEADER = "date,company,sector,role,role_type,channel,status,contact_person,fit_rating,notes,cv_file,cover_letter_file,source,deadline\n"


def entry(**over):
    base = {
        "title": "Project Manager",
        "company": "Acme",
        "url": "https://example.com/job",
        "deadline": None,
        "status": "ranked",
        "rank_score": 70,
        "rank_verdict": "Good Fit",
        "location_verdict": "PASS",
        "language_gate": "PASS",
    }
    base.update(over)
    return base


class NextApplicationCase(unittest.TestCase):
    def setUp(self):
        self._tmp = TemporaryDirectory()
        self.tmp = Path(self._tmp.name)
        self.addCleanup(self._tmp.cleanup)
        self.state = self.tmp / "seen_jobs.json"
        self.tracker = self.tmp / "tracker.csv"
        self.cv_dir = self.tmp / "cv"
        self.cv_dir.mkdir()

    def write_state(self, seen):
        self.state.write_text(json.dumps({"seen": seen}), encoding="utf-8")

    def run_tool(self, *args, expect=0):
        proc = subprocess.run(
            [sys.executable, str(TOOL), *args, "--state", str(self.state), "--today", TODAY],
            capture_output=True,
            text=True,
            encoding="utf-8",
        )
        self.assertEqual(proc.returncode, expect, proc.stderr)
        return json.loads(proc.stdout) if expect == 0 else proc.stderr

    def pick(self, *args):
        return self.run_tool("pick", "--tracker", str(self.tracker), "--cv-dir", str(self.cv_dir), *args)

    def keys(self, *args):
        return [c["key"] for c in self.pick(*args)["candidates"]]

    def test_best_score_first_and_limit(self):
        self.write_state({"low": entry(rank_score=61), "top": entry(rank_score=80), "mid": entry(rank_score=70)})
        self.assertEqual(self.keys(), ["top", "mid", "low"])
        self.assertEqual(self.keys("--limit", "1"), ["top"])

    def test_only_ranked_entries_at_or_above_the_floor(self):
        self.write_state({
            "new": entry(status="new"),
            "skipped": entry(status="skipped"),
            "expired": entry(status="expired"),
            "weak": entry(rank_score=59),
            "floor": entry(rank_score=60),
            "unscored": entry(rank_score=None),
        })
        out = self.pick()
        self.assertEqual([c["key"] for c in out["candidates"]], ["floor"])
        self.assertEqual(out["excluded"], {"below_min_score": 2})
        self.assertEqual(self.keys("--min-score", "50"), ["floor", "weak"])

    def test_tracker_row_excludes_by_company_and_role(self):
        # The scraper's company name is longer than the tracker's.
        self.write_state({"a": entry(company="Accenture UK & Ireland", title="AI Transformation & Process Excellence Manager")})
        self.tracker.write_text(
            HEADER + "2026-09-26,Accenture,,AI Transformation & Process Excellence Manager,,portal,applied,,74,,,,,\n",
            encoding="utf-8",
        )
        out = self.pick()
        self.assertEqual(out["candidates"], [])
        self.assertEqual(out["excluded"], {"in_tracker": 1})

    def test_shared_first_word_is_not_the_same_company(self):
        self.write_state({
            "boa": entry(company="Bank of America", title="Business Analyst"),
            "aa": entry(company="The AA Ireland", title="Project Manager"),
        })
        self.tracker.write_text(
            HEADER
            + "2026-10-01,Bank of Ireland,,Business Analyst,,portal,applied,,70,,,,,\n"
            + "2026-10-01,The Example Group Limited,,Project Manager,,portal,applied,,70,,,,,\n",
            encoding="utf-8",
        )
        self.assertEqual(sorted(self.keys()), ["aa", "boa"])

    def test_tracker_row_excludes_by_source_url(self):
        # /apply took the role title from the employer's page, so only the URL still matches.
        self.write_state({"a": entry(title="PM (Onboarding), AVP", url="https://example.com/job/9")})
        self.tracker.write_text(
            HEADER + "2026-10-13,Acme,,Project Manager,,portal,drafted,,70,,,,https://example.com/job/9,\n",
            encoding="utf-8",
        )
        self.assertEqual(self.keys(), [])

    def test_existing_cv_file_excludes(self):
        self.write_state({
            "has_cv": entry(company="State Street", title="Project Manager & Operational Readiness Manager"),
            "longer_name": entry(company="State Street Corporation", title="Project Manager & Operational Readiness Manager"),
            "other_role": entry(company="State Street", title="Digital Assets Lead"),
        })
        (self.cv_dir / "main_state_street_project_manager_operational_readiness_manager.tex").write_text("", encoding="utf-8")
        out = self.pick()
        self.assertEqual([c["key"] for c in out["candidates"]], ["other_role"])
        self.assertEqual(out["excluded"], {"cv_exists": 2})

    def test_vetoes_and_passed_deadline_exclude(self):
        self.write_state({
            "loc": entry(location_verdict="FAIL"),
            "lang": entry(language_gate="FAIL"),
            "closed": entry(deadline="2026-10-12"),
            "closes_today": entry(deadline=TODAY),
            "flagged": entry(location_verdict="FLAG"),
            "bad_date": entry(deadline="ASAP"),
        })
        out = self.pick("--limit", "10")
        self.assertEqual(sorted(c["key"] for c in out["candidates"]), ["bad_date", "closes_today", "flagged"])
        self.assertEqual(out["excluded"], {"vetoed": 2, "deadline_passed": 1})

    def test_urgent_deadline_wins_a_tie(self):
        self.write_state({
            "none": entry(),
            "far": entry(deadline="2026-12-01"),
            "soon": entry(deadline="2026-10-16"),
            "better": entry(rank_score=71),
        })
        self.assertEqual(self.keys("--limit", "10"), ["better", "soon", "far", "none"])

    def test_mark_removes_a_job_from_later_picks(self):
        self.write_state({
            "a": entry(title="Change Manager", rank_score=80),
            "b": entry(title="Business Analyst", rank_score=70),
            "c": entry(rank_score=65),
        })
        out = self.run_tool("mark", "--key", "a", "--outcome", "passed", "--reason", "grade too senior")
        self.assertEqual(out["application"], {"outcome": "passed", "date": TODAY, "reason": "grade too senior"})
        self.run_tool("mark", "--key", "b", "--outcome", "drafted")
        self.assertEqual(self.keys(), ["c"])
        seen = json.loads(self.state.read_text(encoding="utf-8"))["seen"]
        self.assertEqual(seen["a"]["status"], "ranked")
        self.assertEqual(seen["a"]["rank_score"], 80)

    def test_mark_covers_another_listing_of_the_same_job(self):
        # Two portals, two company spellings, two keys - one job.
        self.write_state({
            "linkedin": entry(company="Standard Life plc", title="Change Manager", rank_score=74, url="https://a.example/1"),
            "efc": entry(company="Standard Life", title="Change Manager", rank_score=63, url="https://b.example/2"),
            "other": entry(company="Standard Life", title="Business Analyst", rank_score=61),
        })
        self.run_tool("mark", "--key", "linkedin", "--outcome", "drafted")
        out = self.pick()
        self.assertEqual([c["key"] for c in out["candidates"]], ["other"])
        self.assertEqual(out["excluded"], {"marked": 2})

    def test_mark_expired_retires_the_entry_and_stays_revivable(self):
        self.write_state({"a": entry()})
        out = self.run_tool("mark", "--key", "a", "--outcome", "expired")
        self.assertEqual((out["status"], out["application"]), ("expired", None))
        self.assertEqual(self.keys(), [])
        # `/rank --all` re-scoring sets the status back; nothing else may hold it out.
        seen = json.loads(self.state.read_text(encoding="utf-8"))["seen"]
        seen["a"]["status"] = "ranked"
        self.write_state(seen)
        self.assertEqual(self.keys(), ["a"])

    def test_mark_unknown_key_fails_and_writes_nothing(self):
        self.write_state({"a": entry()})
        before = self.state.read_text(encoding="utf-8")
        self.assertIn("no such key", self.run_tool("mark", "--key", "zzz", "--outcome", "passed", expect=1))
        self.assertEqual(self.state.read_text(encoding="utf-8"), before)


if __name__ == "__main__":
    unittest.main()
