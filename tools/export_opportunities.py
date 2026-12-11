#!/usr/bin/env python3
"""Write a slim my-data/reports/opportunities.json for the tracker artifact.

Keeps ranked and new jobs from my-data/job_scraper/seen_jobs.json, drops any job
already in my-data/job_search_tracker.csv (company + role match), and keeps only the
fields the artifact page shows.
"""
import csv
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FIELDS = ["title", "company", "location", "url", "posted_date", "deadline", "fit",
          "rank_score", "rank_verdict", "strengths", "gaps", "language_gate"]


def norm(s):
    return re.sub(r"[^a-z0-9]", "", (s or "").lower())


def key(company, role):
    # First word of the company only: the scraper says "Accenture UK & Ireland"
    # where the tracker says "Accenture".
    return norm((company or "").split(" ")[0]) + "|" + norm(role)


def main():
    seen = json.loads((ROOT / "my-data/job_scraper/seen_jobs.json").read_text(encoding="utf-8"))["seen"]
    tracker = ROOT / "my-data/job_search_tracker.csv"
    applied = set()
    if tracker.exists():
        with tracker.open(encoding="utf-8", newline="") as f:
            for r in csv.DictReader(f):
                applied |= {key(r.get("company"), r.get("role")), (r.get("source") or "").strip()} - {""}
    jobs = [{"id": k, "status": v["status"], **{f: v.get(f) for f in FIELDS if v.get(f) is not None}}
            for k, v in seen.items()
            if v.get("status") in ("ranked", "new") and key(v.get("company"), v.get("title")) not in applied
            and (v.get("url") or "") not in applied]
    out = ROOT / "my-data/reports/opportunities.json"
    out.parent.mkdir(exist_ok=True)
    out.write_text(json.dumps({"jobs": jobs}, ensure_ascii=False), encoding="utf-8")
    sys.stdout.write(f"{len(jobs)} jobs -> {out.relative_to(ROOT)}\n")


if __name__ == "__main__":
    main()
