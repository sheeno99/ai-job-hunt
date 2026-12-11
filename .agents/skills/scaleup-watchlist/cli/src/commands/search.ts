import {
  boardUrl,
  getJSON,
  jobsFromBoard,
  loadWatchlist,
  matchesLocation,
  matchesQuery,
  withinAge,
  writeError,
  type Company,
  type Job,
} from "../helpers.js"

export interface SearchOpts {
  query?: string
  location: string
  jobage?: number
  page: number
  limit: number
  companies: string[]
  tags: string[]
  format: "json" | "table" | "plain"
}

const CONCURRENCY = 4

/** Fetch every board, a few at a time; a failed board is recorded, never fatal. */
async function fetchBoards(list: Company[]): Promise<{ jobs: Job[]; errors: { company: string; error: string }[] }> {
  const jobs: Job[] = []
  const errors: { company: string; error: string }[] = []
  let next = 0
  const worker = async () => {
    while (next < list.length) {
      const c = list[next++]
      try {
        const body = await getJSON(boardUrl(c))
        if (body === null) errors.push({ company: c.name, error: `board not found (${c.ats}:${c.slug}); the company may have moved ATS` })
        else jobs.push(...jobsFromBoard(c, body))
      } catch (e) {
        errors.push({ company: c.name, error: e instanceof Error ? e.message : String(e) })
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, list.length) }, worker))
  return { jobs, errors }
}

export function selectCompanies(all: Company[], names: string[], tags: string[]): Company[] {
  const n = names.map((x) => x.toLowerCase())
  const t = tags.map((x) => x.toLowerCase())
  return all.filter(
    (c) =>
      (!n.length || n.includes(c.name.toLowerCase()) || n.includes(c.slug.toLowerCase())) &&
      (!t.length || c.tags.some((g) => t.includes(g.toLowerCase()))),
  )
}

export async function runSearch(o: SearchOpts): Promise<number> {
  const list = selectCompanies(loadWatchlist(), o.companies, o.tags)
  if (!list.length) {
    writeError("no watchlist companies match --company/--tag", "NO_COMPANIES")
    return 1
  }
  const { jobs, errors } = await fetchBoards(list)
  if (errors.length === list.length) {
    writeError(`every board failed: ${errors.map((e) => `${e.company}: ${e.error}`).join("; ")}`, "FETCH_FAILED")
    return 1
  }
  const matched = jobs
    .filter((j) => matchesQuery(j, o.query) && matchesLocation(j, o.location) && withinAge(j, o.jobage))
    .sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "") || a.company.localeCompare(b.company))
  const results = matched.slice((o.page - 1) * o.limit, o.page * o.limit).map(({ locations, ...r }) => r)

  if (o.format === "json") {
    const meta = { count: results.length, page: o.page, total: matched.length, boards: list.length, errors }
    process.stdout.write(JSON.stringify({ meta, results }, null, 2) + "\n")
  } else if (o.format === "table") {
    const rows = results.map((r) => [r.date ?? "-", r.company, r.title, r.location ?? "-", r.id])
    const head = ["DATE", "COMPANY", "TITLE", "LOCATION", "ID"]
    const w = head.map((h, i) => Math.min(48, Math.max(h.length, ...rows.map((r) => r[i].length))))
    const line = (r: string[]) => r.map((c, i) => (c.length > w[i] ? c.slice(0, w[i] - 1) + "…" : c.padEnd(w[i]))).join("  ")
    process.stdout.write([line(head), ...rows.map(line)].join("\n") + `\n\n${results.length} of ${matched.length} matches across ${list.length} boards\n`)
  } else {
    for (const r of results) process.stdout.write(`${r.title}\n  ${r.company} · ${r.location ?? "-"} · ${r.date ?? "date unknown"}\n  ${r.url}\n  id: ${r.id}\n\n`)
  }
  for (const e of errors) if (o.format !== "json") process.stderr.write(`warning: ${e.company}: ${e.error}\n`)
  return 0
}
