# scaleup-watchlist-cli

Searches the public Ashby, Greenhouse and Lever job boards of the companies in
`../watchlist.json`. Zero runtime dependencies; `bun install` only adds dev types
for `typecheck`.

```bash
bun run src/cli.ts search -q "operations|automation" --jobage 14 --format table
bun run src/cli.ts detail <id|url> --format plain
bun test            # offline unit + flag tests, plus one live smoke test
SKIP_LIVE=1 bun test   # offline only
```

See `../SKILL.md` for flags and `../url-reference.md` for the endpoints.
