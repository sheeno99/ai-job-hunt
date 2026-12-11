import { boardUrl, decodeEntities, getJSON, htmlToText, jobsFromBoard, loadWatchlist, parseId, writeError, type Company } from "../helpers.js"

export interface DetailOpts {
  id: string
  format: "json" | "plain"
}

function compensation(j: any): string | null {
  const c = j?.compensation
  return (typeof c?.scrapeableCompensationSalarySummary === "string" && c.scrapeableCompensationSalarySummary) ||
    (typeof c?.compensationTierSummary === "string" && c.compensationTierSummary) ||
    null
}

export async function runDetail(o: DetailOpts): Promise<number> {
  const ref = parseId(o.id)
  if (!ref) {
    writeError(
      `cannot parse "${o.id}": pass a search result id (ats:slug:jobId) or a jobs.ashbyhq.com / greenhouse.io / jobs.lever.co URL. ` +
        `Companies that host their own careers page (e.g. stripe.com/jobs/...?gh_jid=) need the id`,
      "BAD_ID",
    )
    return 1
  }
  // Use the watchlist's own entry when there is one (name and tags); otherwise
  // the slug alone is enough to fetch, so any public posting URL works.
  const known = loadWatchlist().find((c) => c.ats === ref.ats && c.slug.toLowerCase() === ref.slug.toLowerCase())
  const company: Company = known ?? { name: ref.slug, ats: ref.ats, slug: ref.slug, tags: [] }

  let raw: any = null
  let description: string | null = null
  if (ref.ats === "ashby") {
    // Ashby has no public single-job endpoint: find the job in its board listing.
    const board = (await getJSON(boardUrl(company))) as any
    raw = (board?.jobs ?? []).find((j: any) => String(j.id) === ref.jobId) ?? null
    if (raw) {
      const plain = typeof raw.descriptionPlain === "string" ? raw.descriptionPlain.replace(/[ \t]*\n[ \t]*/g, "\n").replace(/\n{3,}/g, "\n\n").trim() : ""
      description = plain || htmlToText(raw.descriptionHtml ?? "")
    }
  } else if (ref.ats === "greenhouse") {
    raw = await getJSON(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(company.slug)}/jobs/${encodeURIComponent(ref.jobId)}`)
    // Greenhouse entity-escapes its HTML (&lt;p&gt;), so decode once before stripping tags.
    if (raw) description = htmlToText(decodeEntities(String(raw.content ?? "")))
  } else {
    raw = await getJSON(`https://api.lever.co/v0/postings/${encodeURIComponent(company.slug)}/${encodeURIComponent(ref.jobId)}`)
    if (raw) {
      const lists = ((raw.lists ?? []) as any[]).map((l) => `${l.text}\n${htmlToText(l.content ?? "")}`)
      description = [raw.descriptionPlain, ...lists, raw.additionalPlain].filter((x) => typeof x === "string" && x.trim()).join("\n\n")
    }
  }
  if (!raw) {
    writeError(`posting ${ref.ats}:${ref.slug}:${ref.jobId} not found; it has probably closed`, "NOT_FOUND")
    return 1
  }

  const body = ref.ats === "lever" ? [raw] : { jobs: [raw] }
  const [job] = jobsFromBoard(company, body)
  if (!job) {
    writeError(`posting ${o.id} returned no usable fields`, "PARSE_ERROR")
    return 1
  }
  const { locations, ...rest } = job
  const result = { ...rest, salary: ref.ats === "ashby" ? compensation(raw) : null, description: description || null }

  if (o.format === "plain") {
    process.stdout.write(
      `${result.title}\n${result.company} · ${result.location ?? "-"} · ${result.date ?? "date unknown"}\n` +
        (result.salary ? `Salary: ${result.salary}\n` : "") +
        `${result.url}\n\n${result.description ?? "(no description)"}\n`,
    )
  } else {
    process.stdout.write(JSON.stringify(result, null, 2) + "\n")
  }
  return 0
}
