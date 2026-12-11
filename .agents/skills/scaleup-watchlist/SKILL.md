---
name: scaleup-watchlist
version: 1.0.0
description: >
  Use this skill to search the live careers pages of a curated watchlist of
  growth-stage companies (Irish/UK scale-ups, crypto and trading firms, AI labs,
  fintech infrastructure) through their public Ashby, Greenhouse and Lever job
  boards, or to look up one of their postings. It catches scale-up roles that
  never reach LinkedIn or the Irish job boards. Trigger phrases: search the
  watchlist, scale-up jobs, startup jobs in Dublin, what is Kraken / Kota /
  Anthropic hiring for, growth-stage roles, check company careers pages.
context: fork
enabled: true  # set to false to keep this portal installed but have /scrape skip it
allowed-tools: Bash(bun run .agents/skills/scaleup-watchlist/cli/src/cli.ts *)
---

# Scale-up Watchlist

Searches the job boards of the companies listed in `watchlist.json` (42 on
2026-11-14). Each company publishes its open roles as public JSON through its
applicant-tracking system, the same feed its own careers page renders, so there is
no scraping, no login and no API key. Zero runtime dependencies: it runs with just
`bun`.

Unlike the keyword portals, the result set is bounded by the watchlist: a search
fetches every company's board (4 at a time), then filters locally. **Put all
keywords in one call** with `|` between alternatives rather than running one call
per keyword; each call refetches all 42 boards. Because that one call carries
every keyword, pass `-n 200` rather than the usual ~20 cap, or check
`meta.total` and page on. Use word stems (`operation`, `strateg`, `automat`):
matching is by word prefix, so `operations` would miss "Operational".

## Commands

```bash
bun run .agents/skills/scaleup-watchlist/cli/src/cli.ts search [-q "<keywords>"] [flags]
bun run .agents/skills/scaleup-watchlist/cli/src/cli.ts detail <id|url> [--format json|plain]
```

Search flags:

- `--query` / `-q <text>`: matched on title and department. `|` separates
  alternatives; within one alternative every word must appear, as a whole word
  or word prefix (`ops` does not match "DevOps"). Omit to list everything.
- `--location` / `-l <loc>`: `ireland` (default) keeps Dublin, Cork or Ireland,
  plus remote roles open to Europe/EMEA/anywhere and bare "Remote" roles with no
  region. "Remote - UK" and "Remote (US)" are left out. `london` adds London/UK.
  `any` turns the filter off. Any other text is a substring match (`-l melbourne`).
- `--jobage <days>`: posted within N days. Undated postings are kept.
- `--company <names>`: comma list of watchlist names or slugs.
- `--tag <tags>`: comma list of `scaleup`, `crypto`, `trading`, `ai`, `fintech`.
- `--page <n>`, `--limit` / `-n <n>` (default 50, client-side), `--format json|table|plain`.

`detail` takes a result `id` (`ats:slug:jobId`) or a posting URL on
`jobs.ashbyhq.com`, a `greenhouse.io` host, or `jobs.lever.co`, including
companies not on the watchlist. Some companies serve their Greenhouse jobs on
their own site (Stripe's `url` is `stripe.com/jobs/search?gh_jid=...`); that URL
carries no board name, so pass the `id` instead. EU-hosted Lever
(`jobs.eu.lever.co`) is not supported. It returns the result fields plus `description`
(plain text) and, for Ashby boards that publish it, `salary`.

## Examples

```bash
# The /scrape call: every target keyword in one pass, last 14 days, Ireland
bun run .agents/skills/scaleup-watchlist/cli/src/cli.ts search -q "operation|ops|automat|implement|onboard|chief of staff|transform|enablement|ai adoption|strateg|business process|solutions consult|customer success|forward deployed" --jobage 14 -n 200

# Crypto and trading firms, including London roles
bun run .agents/skills/scaleup-watchlist/cli/src/cli.ts search --tag crypto,trading -l london --format table

# Everything Kraken has open to someone in Ireland
bun run .agents/skills/scaleup-watchlist/cli/src/cli.ts search --company kraken --format table

# AI labs' Dublin go-to-market roles
bun run .agents/skills/scaleup-watchlist/cli/src/cli.ts search --tag ai -q "success|solutions|deployment|enablement" -l dublin --format table

# Full posting
bun run .agents/skills/scaleup-watchlist/cli/src/cli.ts detail ashby:kota:361ce533-0d83-4807-9729-831c57f4ac3c --format plain
```

## Output

| Format | Shape |
|---|---|
| `json` (default) | `{ "meta": { "count", "page", "total", "boards", "errors": [{company, error}] }, "results": [...] }`. Each result: `id`, `title`, `company`, `location`, `date` (YYYY-MM-DD), `url`, `department`, `remote`, `ats`, `tags` |
| `table` | date, company, title, location, id; board errors go to stderr as warnings |
| `plain` | one block per job with its URL and id |

Results are sorted newest first. Errors go to stderr as `{ "error", "code" }`
with exit code 1. A single board failing is **not** an error: it is listed in
`meta.errors` and the rest still return. Only all boards failing exits 1.

## Maintaining the watchlist

`watchlist.json` holds one line per company: `name`, `ats`
(`ashby`|`greenhouse`|`lever`), `slug` (the board name in that system) and `tags`.
To add a company, find its careers page. A link to `jobs.ashbyhq.com/<slug>`,
`job-boards.greenhouse.io/<slug>` or `jobs.lever.co/<slug>` gives both the system
and the slug. Then run `search --company <slug> -l any -n 3` and check that the
jobs really belong to that company: slugs collide (`wise` on Greenhouse is not
Wise the fintech). A board that later returns 404 shows up in `meta.errors` as
"board not found", which usually means the company switched systems.

Checked 2026-11-14 and not on any of the three systems (own careers site or
another ATS such as Workday or SmartRecruiters), so they are left out: Fenergo,
Manna, Clio, Deel, Chainalysis, Copper, Wintermute, Anchorage, Mistral, Talos,
Hidden Road, Revolut, Wise, Rippling, Personio, Payhawk, Yapily, Teamwork,
Workvivo, Glofox, Fire.com, LMAX, Zepz, MoonPay. Cover
these through LinkedIn or a `site:` WebSearch on their own careers page.

## Notes

- Greenhouse's list endpoint carries no department, so Greenhouse jobs match on
  title alone.
- Greenhouse dates are `first_published` (falling back to `updated_at`), Ashby's
  are `publishedAt`, Lever's are `createdAt`.
- Ashby has no single-job endpoint, so `detail` on an Ashby job fetches that
  company's whole board and picks the job out of it.
