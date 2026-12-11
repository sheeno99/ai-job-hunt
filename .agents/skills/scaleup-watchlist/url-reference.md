# Endpoint reference

All three are public, unauthenticated JSON APIs that the ATS vendors document for
companies to build their own careers pages. Checked 2026-11-14 with the CLI's
User-Agent `Mozilla/5.0 (compatible; scaleup-watchlist-cli/1.0)`.

robots.txt: `boards-api.greenhouse.io` disallows only `/embed/`; `api.lever.co`
allows `/` with `Crawl-delay: 1`; `api.ashbyhq.com` serves no robots.txt
(401 "Unauthorized" on that path). The CLI fetches 4 boards at a time, once each per search.

## Ashby

- List: `GET https://api.ashbyhq.com/posting-api/job-board/{slug}?includeCompensation=true`
- Unknown slug: 404. The slug is case-insensitive (`kota` works; job URLs use `Kota`).
- Response: `{ jobs: [...] }`. Fields used: `id` (uuid), `title`, `department`,
  `team`, `location`, `secondaryLocations[].location`,
  `address.postalAddress.addressCountry`, `isRemote`, `workplaceType`
  (`Remote`|`Hybrid`|`OnSite`), `isListed` (false = hidden, skipped),
  `publishedAt` (ISO), `jobUrl`, `descriptionPlain`, `descriptionHtml`,
  `compensation.scrapeableCompensationSalarySummary` / `compensationTierSummary`.
- No single-job endpoint: `detail` refetches the board and finds the id.
- Posting URL: `https://jobs.ashbyhq.com/{slug}/{id}`.

## Greenhouse

- List: `GET https://boards-api.greenhouse.io/v1/boards/{slug}/jobs` (no `content=true`:
  keeps the list small; descriptions come from detail).
- Detail: `GET https://boards-api.greenhouse.io/v1/boards/{slug}/jobs/{id}`; `content`
  is HTML that is itself entity-escaped (`&lt;p&gt;`), so it is decoded twice.
- Unknown slug or closed job: 404.
- Fields used: `id` (number), `title`, `location.name` (may hold several places
  separated by `;`), `first_published`, `updated_at`, `absolute_url` (may point at
  the company's own careers site, e.g. `stripe.com/jobs/search?gh_jid=...`).
- Posting URLs: `job-boards.greenhouse.io/{slug}/jobs/{id}`, the EU host
  `job-boards.eu.greenhouse.io`, older `boards.greenhouse.io`, and embeds
  `boards.greenhouse.io/embed/job_app?for={slug}&gh_jid={id}`. The API host is the
  same for EU boards.

## Lever

- List: `GET https://api.lever.co/v0/postings/{slug}?mode=json`. An unknown slug
  returns 404 (`{"ok":false,"error":"Document not found"}`); a real board with no
  openings returns `[]`.
- Detail: `GET https://api.lever.co/v0/postings/{slug}/{id}`.
- Fields used: `id`, `text` (title), `categories.location`,
  `categories.allLocations[]`, `categories.department`, `categories.team`, `country`,
  `workplaceType` (`remote`|`hybrid`|`onsite`), `createdAt` (epoch ms), `hostedUrl`,
  `descriptionPlain`, `lists[].text` / `lists[].content` (HTML), `additionalPlain`.
- No watchlist company uses Lever today; support is there for additions. Tested
  live on `palantir`.
- EU-hosted Lever boards (`api.eu.lever.co`) are not supported.
