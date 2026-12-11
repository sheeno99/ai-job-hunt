#!/usr/bin/env python3
"""Pick the best-ranked job that has no application drafted yet.

The auto-apply routine drafts one application per run. Choosing the job is a
query over seen_jobs.json, the tracker and cv/, so it runs here instead of
pulling the whole backlog through the model's context.

  pick   list the top eligible ranked jobs, best first
  mark   record what the routine did with a job, so it is not picked again

A ranked job is eligible unless it is below the score floor, vetoed on
location or language, past its deadline, already in the tracker (same job, or
the same URL), already has a my-data/cv/main_<company>_<role>.tex, or it (or another
listing of the same job) carries a mark from an earlier run.

Two listings are the same job when the titles match and one company name is a
leading part of the other: portals disagree on "Standard Life" / "Standard
Life plc", and the scraper stores each spelling under its own key.

Usage:
  python3 tools/next_application.py pick [--limit N] [--min-score N]
  python3 tools/next_application.py mark --key KEY --outcome drafted|passed|expired [--reason TEXT]

Both subcommands print JSON on stdout. Exit 0 on success, 1 on an error.
"""

import argparse
import csv
import json
import re
import sys
from datetime import date
from pathlib import Path

from rank_state import (
    STATE,
    TRACKER,
    URGENT_DAYS,
    _force_utf8_output,
    entry_location_verdict,
    load_state,
    norm,
    parse_iso,
    save_state,
)

ROOT = Path(__file__).resolve().parent.parent
CV_DIR = ROOT / "my-data" / "cv"
MIN_SCORE = 60  # Good Fit and above (04-job-evaluation.md)
SHOWN = ("title", "company", "location", "url", "portal", "rank_score", "rank_verdict", "deadline",
         "posted_date", "language_gate", "language_note", "strengths", "gaps")


def company_words(company) -> list[str]:
    words = str(company or "").split()
    return words[1:] if len(words) > 1 and words[0].lower() == "the" else words


def job_id(company, title) -> tuple[tuple[str, ...], str]:
    return tuple(w for w in map(norm, company_words(company)) if w), norm(title)


def same_job(a, b) -> bool:
    (ca, ta), (cb, tb) = a, b
    n = min(len(ca), len(cb))
    return ta == tb and n > 0 and ca[:n] == cb[:n]


def slug(text) -> str:
    """The Subfolder naming rule in templates/my-data/documents/README.md, as /apply names its files."""
    kept = re.sub(r"[^a-z0-9_]", "", str(text or "").lower().replace(" ", "_"))
    return re.sub(r"_+", "_", kept).strip("_")


def tracked(path: Path) -> tuple[list, set[str]]:
    """Jobs and source URLs already in the tracker."""
    if not path.is_file():
        return [], set()
    with path.open(encoding="utf-8-sig", newline="") as fh:
        rows = list(csv.DictReader(fh))
    jobs = [job_id(r.get("company"), r.get("role")) for r in rows]
    return jobs, {u for u in ((r.get("source") or "").strip() for r in rows) if u}


def has_cv(entry: dict, cv_stems: set[str]) -> bool:
    role = slug(entry.get("title"))
    # The scraper says "Accenture UK & Ireland" where /apply wrote "accenture".
    words = company_words(entry.get("company"))
    names = [entry.get("company")] + [" ".join(words[:n]) for n in range(1, len(words) + 1)]
    return bool(role) and any(f"main_{slug(name)}_{role}" in cv_stems for name in names)


def exclusion(entry: dict, args, ctx) -> str | None:
    """Why this ranked entry is not a candidate, or None when it is."""
    tracker_jobs, tracker_urls, marked_jobs, cv_stems = ctx
    me = job_id(entry.get("company"), entry.get("title"))
    if entry.get("application") or any(same_job(me, job) for job in marked_jobs):
        return "marked"
    if (entry.get("url") or "") in tracker_urls or any(same_job(me, job) for job in tracker_jobs):
        return "in_tracker"
    if has_cv(entry, cv_stems):
        return "cv_exists"
    if entry_location_verdict(entry) == "FAIL" or entry.get("language_gate") == "FAIL":
        return "vetoed"
    deadline = parse_iso(entry.get("deadline"))
    if deadline and deadline < args.today:
        return "deadline_passed"
    score = entry.get("rank_score")
    if isinstance(score, bool) or not isinstance(score, (int, float)) or score < args.min_score:
        return "below_min_score"
    return None


def cmd_pick(args) -> int:
    _, seen = load_state(args.state)
    marked_jobs = [job_id(e.get("company"), e.get("title")) for e in seen.values() if e.get("application")]
    cv_stems = {p.stem for p in args.cv_dir.glob("main_*.tex")}
    ctx = (*tracked(args.tracker), marked_jobs, cv_stems)

    eligible, excluded = [], {}
    for key, entry in seen.items():
        if entry.get("status") != "ranked":
            continue
        reason = exclusion(entry, args, ctx)
        if reason:
            excluded[reason] = excluded.get(reason, 0) + 1
            continue
        deadline = parse_iso(entry.get("deadline"))
        urgent = bool(deadline and (deadline - args.today).days <= URGENT_DAYS)
        row = {"key": key, **{f: entry[f] for f in SHOWN if entry.get(f) is not None}}
        row["location_verdict"] = entry_location_verdict(entry) or "PASS"
        eligible.append((-entry["rank_score"], not urgent, deadline or date.max, row))

    eligible.sort(key=lambda t: t[:3])
    print(json.dumps({
        "candidates": [row for *_, row in eligible[: args.limit]],
        "eligible": len(eligible),
        "excluded": excluded,
        "min_score": args.min_score,
    }, indent=2, ensure_ascii=False))
    return 0


def cmd_mark(args) -> int:
    doc, seen = load_state(args.state)
    entry = seen.get(args.key)
    if entry is None:
        sys.exit(f"no such key in {args.state.name}: {args.key}")
    if args.outcome == "expired":
        # Status only, the same as /rank's sweep, so `/rank --all` can revive it.
        entry["status"] = "expired"
    else:
        entry["application"] = {"outcome": args.outcome, "date": args.today.isoformat(), "reason": args.reason or ""}
    save_state(args.state, doc)
    print(json.dumps({"key": args.key, "status": entry.get("status"), "application": entry.get("application")},
                     indent=2, ensure_ascii=False))
    return 0


def main() -> int:
    _force_utf8_output()
    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("--state", type=Path, default=STATE)
    common.add_argument("--today", type=date.fromisoformat, default=date.today())

    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = ap.add_subparsers(dest="command", required=True)

    pick = sub.add_parser("pick", parents=[common], help="top eligible ranked jobs, best first")
    pick.add_argument("--tracker", type=Path, default=TRACKER)
    pick.add_argument("--cv-dir", type=Path, default=CV_DIR)
    pick.add_argument("--limit", type=int, default=3)
    pick.add_argument("--min-score", type=int, default=MIN_SCORE)
    pick.set_defaults(func=cmd_pick)

    mark = sub.add_parser("mark", parents=[common], help="record the outcome for one job")
    mark.add_argument("--key", required=True)
    mark.add_argument("--outcome", required=True, choices=("drafted", "passed", "expired"))
    mark.add_argument("--reason")
    mark.set_defaults(func=cmd_mark)

    args = ap.parse_args()
    return args.func(args)


if __name__ == "__main__":
    sys.exit(main())
