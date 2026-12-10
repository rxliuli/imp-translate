# Repository Guidelines

## Site Rules & End-to-End Verification

- **Exclude mode first**: For component-based sites, prefer exclude rules (`domain##selector`) over include rules (`domain#+#selector`) unless content lives in one narrow, id-stable slot (see [COMPATIBILITY.md](./COMPATIBILITY.md)).
- **Mandatory full-site audit**: Before finalizing any change to [lib/rules.txt](./lib/rules.txt) or site-specific DOM handling, walk **every surface, viewport (desktop + mobile `390×844` where listed), and interactive state** for that site in [docs/site-audit.md](./docs/site-audit.md) using the built extension in a real browser. Do not stop after verifying only the single URL from a bug report.
- **Inspect live DOM, never guess**: Verify selectors against the real page DOM before adding or changing rules. Prefer structural/semantic hooks over English-only `aria-label` values so rules continue working when the site UI is localized.
- **Keep `lib/rules.txt` concise and public**: `lib/rules.txt` is fetched at runtime for remote rules hot-updates. Keep only short `! URL (verified YYYY-MM-DD)` provenance comments in `lib/rules.txt`, put detailed multi-page QA checklists in `docs/site-audit.md`, and never commit private conversation UUIDs or personal-only links.
- **Regression tests**: Add unit tests in [lib/rules.test.ts](./lib/rules.test.ts) covering every new/updated site rule, and run `pnpm compile && pnpm test`. When changing runtime DOM/rendering code (`lib/dom.ts`, `lib/render.ts`, `entrypoints/*`), also run `pnpm build && pnpm exec playwright test`.

## Remote Rules Hot-Update vs Release

- Pushing `lib/rules.txt` changes to `main` without bumping `package.json` updates rules for existing users via remote rules without triggering a store release workflow.
- Bumping `package.json` version and pushing to `main` triggers the release workflow (GitHub Release + store builds).
