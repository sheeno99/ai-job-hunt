// Data source: the public job-board APIs of three applicant-tracking systems
// (Ashby, Greenhouse, Lever). Each company in ../../watchlist.json publishes its
// open roles there as JSON, unauthenticated - the same feed its own careers page
// renders. No markup to parse: we fetch JSON and reshape it into the
// portal-skill contract's result fields.

import { readFileSync } from "fs"
import { join } from "path"

export type Ats = "ashby" | "greenhouse" | "lever"
export const ATS_LIST: Ats[] = ["ashby", "greenhouse", "lever"]

export interface Company {
  name: string
  ats: Ats
  slug: string
  tags: string[]
}

/** A search result in the portal-skill contract shape; missing values are null. */
export interface Job {
  id: string
  title: string
  company: string
  location: string | null
  date: string | null
  url: string
  department: string | null
  remote: boolean
  ats: Ats
  tags: string[]
  /** Every location string the board gave (primary, secondary, country). */
  locations: string[]
}

export function writeError(error: string, code: string): void {
  process.stderr.write(JSON.stringify({ error, code }) + "\n")
}

export const WATCHLIST_PATH = join(import.meta.dir, "../../watchlist.json")

export function loadWatchlist(path = WATCHLIST_PATH): Company[] {
  const raw = JSON.parse(readFileSync(path, "utf-8")) as { companies?: Company[] }
  const list = raw.companies ?? []
  for (const c of list) {
    if (!c.name || !c.slug || !ATS_LIST.includes(c.ats)) {
      throw new Error(`watchlist entry ${JSON.stringify(c)} needs name, slug and ats (${ATS_LIST.join("|")})`)
    }
    c.tags = c.tags ?? []
  }
  return list
}

/** The public list endpoint for a company's board. */
export function boardUrl(c: Pick<Company, "ats" | "slug">): string {
  const s = encodeURIComponent(c.slug)
  switch (c.ats) {
    case "ashby":
      return `https://api.ashbyhq.com/posting-api/job-board/${s}?includeCompensation=true`
    case "greenhouse":
      return `https://boards-api.greenhouse.io/v1/boards/${s}/jobs`
    case "lever":
      return `https://api.lever.co/v0/postings/${s}?mode=json`
  }
}

const UA = "Mozilla/5.0 (compatible; scaleup-watchlist-cli/1.0)"

/**
 * GET JSON. Retries 429/5xx with exponential backoff and jitter (max 6 retries);
 * returns null on 404 (a board that moved or a job that closed). A connection
 * failure throws at once, so one dead host cannot hang the whole run.
 */
export async function getJSON(url: string): Promise<unknown | null> {
  let delay = 500
  for (let attempt = 0; ; attempt++) {
    let res: Response
    try {
      res = await fetch(url, {
        headers: { "User-Agent": UA, Accept: "application/json" },
        signal: AbortSignal.timeout(20000),
      })
    } catch (e) {
      throw new Error(`could not reach ${new URL(url).host} (${e instanceof Error ? e.message : String(e)})`)
    }
    if (res.status === 404) return null
    if ((res.status === 429 || res.status >= 500) && attempt < 6) {
      await new Promise((r) => setTimeout(r, delay + Math.floor(Math.random() * 500)))
      delay = Math.min(delay * 2, 8000)
      continue
    }
    if (!res.ok) throw new Error(`${new URL(url).host} returned ${res.status} ${res.statusText}`)
    return res.json()
  }
}

const isoDay = (v: unknown): string | null => {
  if (v === null || v === undefined || v === "") return null
  const d = new Date(v as string | number)
  return isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10)
}
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null)
const uniq = (xs: unknown[]): string[] =>
  [...new Set(xs.filter((x): x is string => typeof x === "string" && !!x.trim()).map((x) => x.trim()))]
const arr = (v: unknown): any[] => (Array.isArray(v) ? v : [])
const REMOTE_WORD = /\bremote\b/i

/**
 * Reshape one board's response into Jobs. Pure, so it is tested on fixtures.
 * Each job is parsed on its own: one malformed entry is skipped, never the board.
 */
export function jobsFromBoard(c: Company, body: unknown): Job[] {
  const items = c.ats === "lever" ? arr(body) : arr((body as any)?.jobs)
  const out: Job[] = []
  for (const j of items) {
    try {
      const job = parseJob(c, j)
      if (job) out.push(job)
    } catch {
      // skip this job only
    }
  }
  return out
}

function parseJob(c: Company, j: any): Job | null {
  const base = (id: string, title: string, url: string, locations: string[], extra: Partial<Job>): Job => ({
    id: `${c.ats}:${c.slug}:${id}`,
    title: title.trim(),
    company: c.name,
    location: locations.length ? locations.join("; ") : null,
    date: null,
    url,
    department: null,
    remote: locations.some((l) => REMOTE_WORD.test(l)),
    ats: c.ats,
    tags: c.tags,
    locations,
    ...extra,
  })
  if (c.ats === "ashby") {
    if (j?.isListed === false || !j?.id || !str(j?.title)) return null
    const locs = uniq([j.location, ...arr(j.secondaryLocations).map((s) => s?.location), j.address?.postalAddress?.addressCountry])
    const job = base(String(j.id), j.title, str(j.jobUrl) ?? `https://jobs.ashbyhq.com/${c.slug}/${j.id}`, locs, {
      date: isoDay(j.publishedAt),
      department: str(j.department) ?? str(j.team),
    })
    job.remote = job.remote || j.isRemote === true || j.workplaceType === "Remote"
    return job
  }
  if (c.ats === "greenhouse") {
    if (!j?.id || !str(j?.title)) return null
    const name = j.location?.name
    const locs = uniq(typeof name === "string" ? name.split(/;|\|/) : [])
    return base(String(j.id), j.title, str(j.absolute_url) ?? `https://job-boards.greenhouse.io/${c.slug}/jobs/${j.id}`, locs, {
      date: isoDay(j.first_published ?? j.updated_at),
    })
  }
  if (!j?.id || !str(j?.text)) return null
  const cat = j.categories ?? {}
  // Lever's `country` is an ISO code; only IE carries meaning for this filter.
  const locs = uniq([cat.location, ...arr(cat.allLocations), j.country === "IE" ? "Ireland" : null])
  const job = base(String(j.id), j.text, str(j.hostedUrl) ?? `https://jobs.lever.co/${c.slug}/${j.id}`, locs, {
    date: isoDay(j.createdAt),
    department: str(cat.department) ?? str(cat.team),
  })
  job.remote = job.remote || j.workplaceType === "remote"
  return job
}

/**
 * Keyword match on title + department. `|` separates alternatives; within an
 * alternative every word must appear (as a whole word or word prefix), so
 * "operations|ai automation|implementation" is three alternatives. An empty
 * query matches everything.
 */
export function matchesQuery(job: Pick<Job, "title" | "department">, query: string | undefined): boolean {
  const alts = (query ?? "")
    .split("|")
    .map((a) => a.trim().toLowerCase().split(/\s+/).filter(Boolean))
    .filter((a) => a.length)
  if (!alts.length) return true
  const hay = `${job.title} ${job.department ?? ""}`.toLowerCase()
  const has = (w: string) => new RegExp(`(^|[^a-z0-9])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(hay)
  return alts.some((words) => words.every(has))
}

const IRELAND = /\b(dublin|cork|ireland)\b/i
// Places named like Irish ones that are not in Ireland.
const NOT_IRELAND = /northern ireland|dublin,?\s*(oh|ohio|ca|california|ga|georgia|va|virginia|tx|texas)\b/gi
const isIreland = (x: string) => IRELAND.test(x.replace(NOT_IRELAND, ""))
// Remote roles open to someone living in Ireland. "UK" is deliberately absent:
// a "Remote - UK" role usually needs UK residence. It joins under --location london.
const REMOTE_OPEN = /\b(europe|european|emea|eu|ireland|anywhere|global|worldwide)\b/i
const AMERICAS = /\b(us|usa|u\.s\.|united states|canada|americas?|latam)\b/i
const LONDON = /\b(london|united kingdom|uk)\b/i

export const LOCATION_PRESETS = ["ireland", "london", "any"] as const

/**
 * Location filter. Presets: "ireland" (default) = Dublin, Cork or Ireland, or a
 * remote role open to Europe/EMEA/anywhere (a bare "Remote" with no region is
 * kept, since it may be open); "london" = ireland plus London/UK; "any" = no
 * filter. Any other text is a case-insensitive substring match.
 */
export function matchesLocation(job: Pick<Job, "locations" | "remote">, loc: string): boolean {
  const l = loc.trim().toLowerCase()
  if (l === "any" || !l) return true
  const locs = job.locations
  if (l !== "ireland" && l !== "london") return locs.some((x) => x.toLowerCase().includes(l))
  if (locs.some(isIreland)) return true
  if (l === "london" && locs.some((x) => LONDON.test(x))) return true
  if (!job.remote) return false
  // Judge openness on the remote location itself ("Remote - US" next to an
  // Amsterdam office is still US-only); fall back to every location when none
  // says "remote" (Ashby's isRemote flag with region-only locations).
  const remoteLocs = locs.filter((x) => REMOTE_WORD.test(x))
  const judged = remoteLocs.length ? remoteLocs : locs
  if (judged.some((x) => REMOTE_OPEN.test(x) && !AMERICAS.test(x))) return true
  // Remote with no region named at all ("Remote", or no location): may be open.
  return locs.every((x) => /^\s*remote\s*$/i.test(x))
}

/** True when the job is no older than `days` (undated jobs are kept). */
export function withinAge(job: Pick<Job, "date">, days: number | undefined, today = new Date()): boolean {
  if (!days || !job.date) return true
  const cutoff = new Date(today.getTime() - days * 864e5).toISOString().slice(0, 10)
  return job.date >= cutoff
}

export interface JobRef {
  ats: Ats
  slug: string
  jobId: string
}

/** Parse a search result id (`ats:slug:jobId`) or a posting URL from one of the three ATSs. */
export function parseId(input: string): JobRef | null {
  const s = input.trim()
  const parts = s.split(":")
  if (parts.length === 3 && ATS_LIST.includes(parts[0] as Ats) && parts[1] && parts[2]) {
    return { ats: parts[0] as Ats, slug: parts[1], jobId: parts[2] }
  }
  let u: URL
  try {
    u = new URL(s)
  } catch {
    return null
  }
  const seg = u.pathname.split("/").filter(Boolean)
  if (u.host === "jobs.ashbyhq.com" && seg.length >= 2) return { ats: "ashby", slug: decodeURIComponent(seg[0]), jobId: seg[1] }
  if (/(^|\.)greenhouse\.io$/.test(u.host)) {
    const gh = u.searchParams.get("gh_jid"), forSlug = u.searchParams.get("for")
    if (gh && forSlug) return { ats: "greenhouse", slug: forSlug, jobId: gh }
    const i = seg.indexOf("jobs")
    if (i >= 1 && seg[i + 1]) return { ats: "greenhouse", slug: seg[i - 1], jobId: seg[i + 1] }
  }
  // EU-hosted Lever (jobs.eu.lever.co) uses another API host and is not supported.
  if (u.host === "jobs.lever.co" && seg.length >= 2) return { ats: "lever", slug: seg[0], jobId: seg[1] }
  return null
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " }
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const n = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return isNaN(n) ? m : String.fromCodePoint(n)
    }
    return ENTITIES[e.toLowerCase()] ?? m
  })
}

/** HTML to readable text: block tags become line breaks, list items get bullets. */
export function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
      .replace(/<li[^>]*>/gi, "\n- ")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|h[1-6]|ul|ol|tr)>/gi, "\n")
      .replace(/<[^>]+>/g, ""),
  )
    .replace(/[ \t ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}
