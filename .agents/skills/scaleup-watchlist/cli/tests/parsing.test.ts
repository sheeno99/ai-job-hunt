import { describe, test, expect } from "bun:test"
import {
  boardUrl,
  htmlToText,
  jobsFromBoard,
  loadWatchlist,
  matchesLocation,
  matchesQuery,
  parseId,
  withinAge,
  type Company,
} from "../src/helpers"
import { selectCompanies } from "../src/commands/search"

// Network-free: fixtures are trimmed copies of real responses (2026-11-14).
const ashbyCo: Company = { name: "Kota", ats: "ashby", slug: "kota", tags: ["scaleup"] }
const ghCo: Company = { name: "Stripe", ats: "greenhouse", slug: "stripe", tags: ["fintech"] }
const leverCo: Company = { name: "Palantir", ats: "lever", slug: "palantir", tags: [] }

const ashbyBody = {
  jobs: [
    {
      id: "361ce533", title: "Implementation Manager", department: "Operations", team: "Ops",
      location: "London", secondaryLocations: [{ location: "Dublin" }],
      address: { postalAddress: { addressCountry: "United Kingdom" } },
      publishedAt: "2026-10-27T09:00:00.000+00:00", isListed: true, isRemote: false, workplaceType: "Hybrid",
      jobUrl: "https://jobs.ashbyhq.com/Kota/361ce533",
    },
    { id: "hidden", title: "Unlisted", isListed: false, location: "Dublin" },
    { id: "blank", title: "  ", location: "Dublin" },
  ],
}
const ghBody = {
  jobs: [
    { id: 8326579, title: "Strategy and Analytics Business Partner", location: { name: "Dublin, Ireland; London" },
      first_published: "2026-11-04T10:00:00-05:00", updated_at: "2026-11-10T00:00:00Z", absolute_url: "https://stripe.com/jobs/search?gh_jid=8326579" },
    { id: 2, title: "Account Executive", location: { name: "Remote - US" }, first_published: null, updated_at: "2026-11-01T00:00:00Z", absolute_url: "" },
  ],
}
const leverBody = [
  { id: "6ed7", text: "Ops Lead", categories: { location: "Remote", allLocations: ["Remote"], department: "Operations" },
    workplaceType: "remote", createdAt: 1754870400000, hostedUrl: "https://jobs.lever.co/palantir/6ed7" },
]

describe("jobsFromBoard", () => {
  test("ashby: keeps listed jobs, merges locations, reads dates and department", () => {
    const jobs = jobsFromBoard(ashbyCo, ashbyBody)
    expect(jobs).toHaveLength(1)
    const j = jobs[0]
    expect(j.id).toBe("ashby:kota:361ce533")
    expect(j.company).toBe("Kota")
    expect(j.locations).toEqual(["London", "Dublin", "United Kingdom"])
    expect(j.location).toBe("London; Dublin; United Kingdom")
    expect(j.date).toBe("2026-10-27")
    expect(j.department).toBe("Operations")
    expect(j.remote).toBe(false)
    expect(j.tags).toEqual(["scaleup"])
  })

  test("greenhouse: splits multi-location names, falls back to updated_at and a built URL", () => {
    const [a, b] = jobsFromBoard(ghCo, ghBody)
    expect(a.locations).toEqual(["Dublin, Ireland", "London"])
    expect(a.date).toBe("2026-11-04")
    expect(b.date).toBe("2026-11-01")
    expect(b.url).toBe("https://job-boards.greenhouse.io/stripe/jobs/2")
    expect(b.remote).toBe(true)
  })

  test("lever: epoch-ms dates and remote workplace", () => {
    const [j] = jobsFromBoard(leverCo, leverBody)
    expect(j.title).toBe("Ops Lead")
    expect(j.date).toBe("2025-08-11")
    expect(j.remote).toBe(true)
    expect(j.department).toBe("Operations")
  })

  test("one malformed job is skipped without losing the rest of the board", () => {
    const body = { jobs: [{ id: "bad", title: "Broken", location: 42, secondaryLocations: "Dublin" }, ...ashbyBody.jobs] }
    const jobs = jobsFromBoard(ashbyCo, body)
    expect(jobs.map((j) => j.title)).toContain("Implementation Manager")
    for (const j of jobs) for (const l of j.locations) expect(l.length).toBeGreaterThan(1)
  })

  test("lever: ISO country IE becomes Ireland, other codes are dropped", () => {
    const [ie] = jobsFromBoard(leverCo, [{ ...leverBody[0], categories: { location: "Remote" }, country: "IE" }])
    expect(ie.locations).toEqual(["Remote", "Ireland"])
    const [us] = jobsFromBoard(leverCo, [{ ...leverBody[0], categories: { location: "Remote" }, country: "US" }])
    expect(us.locations).toEqual(["Remote"])
  })

  test("malformed bodies yield no jobs instead of throwing", () => {
    expect(jobsFromBoard(ashbyCo, null)).toEqual([])
    expect(jobsFromBoard(ghCo, { jobs: "nope" as any })).toEqual([])
    expect(jobsFromBoard(leverCo, { not: "an array" })).toEqual([])
  })
})

describe("matchesQuery", () => {
  const job = { title: "Lead, Business Operations - Payward Services", department: "Strategy" }
  test("empty query matches", () => expect(matchesQuery(job, undefined)).toBe(true))
  test("all words of one alternative must appear", () => {
    expect(matchesQuery(job, "business operations")).toBe(true)
    expect(matchesQuery(job, "business automation")).toBe(false)
  })
  test("| separates alternatives", () => expect(matchesQuery(job, "automation|payward")).toBe(true))
  test("matches department too", () => expect(matchesQuery(job, "strategy")).toBe(true))
  test("word-prefix, not mid-word: 'ops' does not match 'devops'", () => {
    expect(matchesQuery({ title: "Senior DevOps Engineer", department: null }, "ops")).toBe(false)
    expect(matchesQuery({ title: "Operations Manager", department: null }, "operation")).toBe(true)
  })
  test("regex characters in the query are literal", () => {
    expect(matchesQuery({ title: "C++ Developer", department: null }, "c++")).toBe(true)
  })
})

describe("matchesLocation", () => {
  const at = (locations: string[], remote = false) => ({ locations, remote })
  test("ireland preset: Dublin, Cork or Ireland", () => {
    expect(matchesLocation(at(["Dublin, IE"]), "ireland")).toBe(true)
    expect(matchesLocation(at(["Cork"]), "ireland")).toBe(true)
    expect(matchesLocation(at(["London"]), "ireland")).toBe(false)
  })
  test("ireland preset: remote roles open to Europe count; US-only and UK-only do not", () => {
    expect(matchesLocation(at(["Remote - European Union"], true), "ireland")).toBe(true)
    expect(matchesLocation(at(["Remote (US)"], true), "ireland")).toBe(false)
    expect(matchesLocation(at(["UK - Remote"], true), "ireland")).toBe(false)
    expect(matchesLocation(at(["Remote"], true), "ireland")).toBe(true)
    expect(matchesLocation(at([], true), "ireland")).toBe(true)
  })
  test("a non-remote job naming Europe is not kept", () => {
    expect(matchesLocation(at(["Europe"]), "ireland")).toBe(false)
  })
  test("US Dublins and Northern Ireland are not Ireland", () => {
    expect(matchesLocation(at(["Dublin, OH"]), "ireland")).toBe(false)
    expect(matchesLocation(at(["Dublin, California"]), "ireland")).toBe(false)
    expect(matchesLocation(at(["Belfast, Northern Ireland"]), "ireland")).toBe(false)
    expect(matchesLocation(at(["Dublin, Ireland"]), "ireland")).toBe(true)
  })
  test("'anywhere in the US' is not open to Ireland", () => {
    expect(matchesLocation(at(["Remote - Anywhere in the US"], true), "ireland")).toBe(false)
  })
  test("a Europe office location does not make a US-remote role open", () => {
    expect(matchesLocation(at(["EU Hybrid - Amsterdam", "Remote - US"], true), "ireland")).toBe(false)
  })
  test("remote flag with region-only locations still counts (Ashby isRemote)", () => {
    expect(matchesLocation(at(["Europe", "United Kingdom"], true), "ireland")).toBe(true)
  })
  test("london preset adds London/UK", () => {
    expect(matchesLocation(at(["London, UK"]), "london")).toBe(true)
    expect(matchesLocation(at(["UK - Remote"], true), "london")).toBe(true)
  })
  test("any and free text", () => {
    expect(matchesLocation(at(["Tokyo"]), "any")).toBe(true)
    expect(matchesLocation(at(["Melbourne, Australia"]), "melbourne")).toBe(true)
    expect(matchesLocation(at(["Sydney"]), "melbourne")).toBe(false)
  })
})

describe("withinAge", () => {
  const today = new Date("2026-11-14T12:00:00Z")
  test("keeps recent, drops old, keeps undated", () => {
    expect(withinAge({ date: "2026-11-01" }, 14, today)).toBe(true)
    expect(withinAge({ date: "2026-10-30" }, 14, today)).toBe(false)
    expect(withinAge({ date: null }, 14, today)).toBe(true)
    expect(withinAge({ date: "2020-01-01" }, undefined, today)).toBe(true)
  })
})

describe("parseId", () => {
  test("result ids, including slugs with dots", () => {
    expect(parseId("ashby:kraken.com:abc")).toEqual({ ats: "ashby", slug: "kraken.com", jobId: "abc" })
  })
  test("posting URLs from each ATS", () => {
    expect(parseId("https://jobs.ashbyhq.com/Kota/361ce533")).toEqual({ ats: "ashby", slug: "Kota", jobId: "361ce533" })
    expect(parseId("https://job-boards.greenhouse.io/stripe/jobs/8326579")).toEqual({ ats: "greenhouse", slug: "stripe", jobId: "8326579" })
    expect(parseId("https://job-boards.eu.greenhouse.io/flowdesk/jobs/4991121101")?.slug).toBe("flowdesk")
    expect(parseId("https://boards.greenhouse.io/embed/job_app?for=gemini&token=1&gh_jid=8359798")).toEqual({ ats: "greenhouse", slug: "gemini", jobId: "8359798" })
    expect(parseId("https://jobs.lever.co/palantir/6ed7/apply")).toEqual({ ats: "lever", slug: "palantir", jobId: "6ed7" })
  })
  test("unsupported URL shapes are rejected, not misreported as closed", () => {
    // Self-hosted Greenhouse careers page: no board slug in the URL.
    expect(parseId("https://stripe.com/jobs/search?gh_jid=8326579")).toBeNull()
    // EU Lever lives on a different API host the CLI does not call.
    expect(parseId("https://jobs.eu.lever.co/acme/123")).toBeNull()
  })
  test("unknown input", () => {
    expect(parseId("https://www.linkedin.com/jobs/view/123")).toBeNull()
    expect(parseId("workday:x:y")).toBeNull()
    expect(parseId("garbage")).toBeNull()
  })
})

describe("htmlToText", () => {
  test("strips tags, decodes entities, bullets list items", () => {
    expect(htmlToText("<p>Hi &amp; welcome</p><ul><li>One</li><li>Two&#39;s</li></ul>")).toBe("Hi & welcome\n\n- One\n- Two's")
  })
  test("greenhouse double-escaped HTML decodes in two passes", () => {
    expect(htmlToText(htmlToText("&lt;p&gt;About &amp;amp; us&lt;/p&gt;"))).toBe("About & us")
  })
})

describe("watchlist", () => {
  test("every entry is valid and unique", () => {
    const list = loadWatchlist()
    expect(list.length).toBeGreaterThan(30)
    const keys = list.map((c) => `${c.ats}:${c.slug.toLowerCase()}`)
    expect(new Set(keys).size).toBe(keys.length)
    for (const c of list) expect(boardUrl(c)).toMatch(/^https:\/\//)
  })
  test("selectCompanies filters by name/slug and tag", () => {
    const list = loadWatchlist()
    expect(selectCompanies(list, ["kraken.com"], []).map((c) => c.name)).toEqual(["Kraken"])
    expect(selectCompanies(list, ["KOTA"], []).map((c) => c.name)).toEqual(["Kota"])
    expect(selectCompanies(list, [], ["crypto"]).every((c) => c.tags.includes("crypto"))).toBe(true)
    expect(selectCompanies(list, ["nobody"], [])).toEqual([])
  })
})
