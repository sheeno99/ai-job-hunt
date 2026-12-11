#!/usr/bin/env bun
// Self-contained CLI that searches the public job boards of a curated watchlist of
// growth-stage companies (../../watchlist.json). Zero runtime dependencies: plain
// bun + fetch, so it runs on a fresh clone with nothing installed.

import { runSearch, type SearchOpts } from "./commands/search.js"
import { runDetail } from "./commands/detail.js"
import { writeError } from "./helpers.js"

type Flags = { _: string[] } & Record<string, string | boolean | string[]>
const ALIAS: Record<string, string> = { q: "query", n: "limit", l: "location" }

function parseFlags(argv: string[]): Flags {
  const flags: Flags = { _: [] }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (!a.startsWith("-")) {
      flags._.push(a)
      continue
    }
    const name = a.replace(/^-+/, "")
    const key = ALIAS[name] ?? name
    const next = argv[i + 1]
    if (next !== undefined && !next.startsWith("-")) {
      flags[key] = next
      i++
    } else flags[key] = true
  }
  return flags
}

const HELP = `scaleup-watchlist — search the public job boards of a curated list of growth-stage companies

USAGE
  bun run src/cli.ts search [-q "<keywords>"] [flags] [--format json|table|plain]
  bun run src/cli.ts detail <id|url> [--format json|plain]

SEARCH FLAGS
  --query, -q <text>      Keywords matched on title + department. "|" separates
                          alternatives; within one, every word must appear.
                          e.g. -q "operations|automation|implementation|chief of staff"
  --location, -l <loc>    ireland (default: Dublin/Cork/Ireland + remote open to Europe)
                          | london (ireland + London/UK) | any | free text substring
  --jobage <days>         Posted within N days (undated postings are kept).
  --company <names>       Comma list of watchlist names or slugs.
  --tag <tags>            Comma list: scaleup, crypto, trading, ai, fintech.
  --page <n>              1-indexed page. Default 1.
  --limit, -n <n>         Results per page (client-side). Default 50.
  --format <fmt>          json (default) | table | plain.

DETAIL
  <id|url>                A search result id (ats:slug:jobId) or a jobs.ashbyhq.com /
                          greenhouse.io / jobs.lever.co posting URL.

EXAMPLES
  bun run src/cli.ts search -q "operations|automation" --jobage 14 --format table
  bun run src/cli.ts search --tag crypto -l london --format table
  bun run src/cli.ts detail ashby:kota:cf1dc9c1-dcfb-48ff-aade-8b11c5180216 --format plain

Companies live in watchlist.json (one line each). Edit it to add or drop one.
`

const KNOWN: Record<string, Set<string>> = {
  search: new Set(["query", "location", "jobage", "company", "tag", "page", "limit", "format", "help", "h"]),
  detail: new Set(["format", "help", "h"]),
}

function intFlag(name: string, raw: unknown): number | null {
  const v = typeof raw === "string" ? Number(raw.trim()) : NaN
  if (!Number.isInteger(v) || v < 1) {
    writeError(`--${name} must be a whole number of at least 1, got "${raw}"`, "BAD_ARG")
    return null
  }
  return v
}

const list = (raw: unknown): string[] =>
  typeof raw === "string" ? raw.split(",").map((s) => s.trim()).filter(Boolean) : []

async function main(): Promise<number> {
  const flags = parseFlags(process.argv.slice(2))
  const cmd = flags._[0]
  if (!cmd || flags.help || flags.h) {
    process.stdout.write(HELP)
    return cmd ? 0 : 1
  }
  const known = KNOWN[cmd]
  if (!known) {
    writeError(`Unknown command "${cmd}"`, "BAD_CMD")
    return 1
  }
  for (const key of Object.keys(flags)) {
    if (key !== "_" && !known.has(key)) {
      writeError(`unknown flag --${key} for '${cmd}'; flags are never silently ignored, see --help`, "UNKNOWN_FLAG")
      return 1
    }
  }
  const fmt = typeof flags.format === "string" ? flags.format : "json"

  if (cmd === "search") {
    if (flags._.length > 1) {
      writeError(`unexpected argument "${flags._[1]}"; keywords go in -q "<keywords>"`, "BAD_ARG")
      return 1
    }
    if (!["json", "table", "plain"].includes(fmt)) {
      writeError(`--format must be json|table|plain, got "${fmt}"`, "BAD_ARG")
      return 1
    }
    for (const name of ["query", "location", "company", "tag"]) {
      if (flags[name] === true) {
        writeError(`--${name} needs a value`, "BAD_ARG")
        return 1
      }
    }
    const nums: Record<string, number | undefined> = {}
    for (const name of ["jobage", "page", "limit"]) {
      if (flags[name] === undefined) continue
      const v = intFlag(name, flags[name])
      if (v === null) return 1
      nums[name] = v
    }
    const opts: SearchOpts = {
      query: flags.query as string | undefined,
      location: (flags.location as string | undefined) ?? "ireland",
      jobage: nums.jobage,
      page: nums.page ?? 1,
      limit: nums.limit ?? 50,
      companies: list(flags.company),
      tags: list(flags.tag),
      format: fmt as SearchOpts["format"],
    }
    return runSearch(opts)
  }

  const id = flags._[1]
  if (!id) {
    writeError("detail requires an <id|url>", "NO_ID")
    return 1
  }
  if (!["json", "plain"].includes(fmt)) {
    writeError(`--format must be json|plain, got "${fmt}"`, "BAD_ARG")
    return 1
  }
  return runDetail({ id, format: fmt as "json" | "plain" })
}

main()
  .then((code) => process.exit(code))
  .catch((e) => {
    writeError(e instanceof Error ? e.message : String(e), "INTERNAL_ERROR")
    process.exit(1)
  })
