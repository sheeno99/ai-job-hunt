import { describe, test, expect } from "bun:test"
import { runCLI, parseJSON } from "./helpers"

const err = (stderr: string): { error?: string; code?: string } => {
  try {
    return JSON.parse(stderr.split("\n")[0])
  } catch {
    return {}
  }
}

// Validation runs before any network call.
describe("flag validation (offline)", () => {
  test("unknown flag exits 1 with UNKNOWN_FLAG on stderr", async () => {
    const r = await runCLI(["search", "--bogus", "x"])
    expect(r.exitCode).toBe(1)
    expect(r.stdout).toBe("")
    expect(err(r.stderr).code).toBe("UNKNOWN_FLAG")
  })
  for (const v of ["0", "1.5", "foo"]) {
    test(`--jobage ${v} exits 1 with BAD_ARG`, async () => {
      const r = await runCLI(["search", "--jobage", v])
      expect(r.exitCode).toBe(1)
      expect(err(r.stderr).code).toBe("BAD_ARG")
    })
  }
  test("bad --format exits 1", async () => {
    const r = await runCLI(["search", "--format", "xml"])
    expect(err(r.stderr).code).toBe("BAD_ARG")
  })
  test("--query with no value exits 1 instead of matching everything", async () => {
    const r = await runCLI(["search", "--query"])
    expect(err(r.stderr).code).toBe("BAD_ARG")
  })
  test("a stray positional (forgotten -q) exits 1 instead of returning everything", async () => {
    const r = await runCLI(["search", "operations", "--company", "kota"])
    expect(r.exitCode).toBe(1)
    expect(err(r.stderr).code).toBe("BAD_ARG")
  })
  test("unknown --company exits 1 with NO_COMPANIES", async () => {
    const r = await runCLI(["search", "--company", "nobody-at-all"])
    expect(err(r.stderr).code).toBe("NO_COMPANIES")
  })
  test("detail without an id exits 1 with NO_ID", async () => {
    expect(err((await runCLI(["detail"])).stderr).code).toBe("NO_ID")
  })
  test("detail with an unparseable id exits 1 with BAD_ID", async () => {
    expect(err((await runCLI(["detail", "nonsense"])).stderr).code).toBe("BAD_ID")
  })
  test("unknown command exits 1", async () => {
    expect(err((await runCLI(["frobnicate"])).stderr).code).toBe("BAD_CMD")
  })
})

// Live smoke test: one small board, low volume. Set SKIP_LIVE=1 to skip offline.
describe.skipIf(!!process.env.SKIP_LIVE)("live", () => {
  test("search on one board returns contract-shaped results, and detail resolves one", async () => {
    const out = parseJSON<{ meta: { count: number; page: number; errors: unknown[] }; results: any[] }>(
      await runCLI(["search", "--company", "kota", "-l", "any", "-n", "3"]),
    )
    expect(out.meta.page).toBe(1)
    expect(out.meta.errors).toEqual([])
    expect(out.results.length).toBeGreaterThan(0)
    for (const r of out.results) {
      for (const k of ["id", "title", "company", "location", "date", "url"]) expect(k in r).toBe(true)
      expect(r.id).toMatch(/^ashby:kota:/)
      expect(r.url).toMatch(/^https:\/\/jobs\.ashbyhq\.com\//)
    }
    const d = parseJSON<{ title: string; description: string | null }>(await runCLI(["detail", out.results[0].id]))
    expect(d.title).toBe(out.results[0].title)
    expect((d.description ?? "").length).toBeGreaterThan(100)
    expect(d.description).not.toMatch(/<\/?[a-z]+>/i)
  })
})
