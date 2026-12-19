# AGENTS.md

**Code review:** new features get multi-round review before `main`; follow [REVIEW.md](REVIEW.md) (when to review, briefs, report format, checklist).

## Cursor Cloud specific instructions

This is an **Astro** site (No Man's Sky Recipes) on **Cloudflare Workers** (Worker `nms`, `wrangler.jsonc`): every page is prerendered and served as a static asset except the alliance directory, which runs in the Worker on Cloudflare D1. All game data lives as static JSON in `src/data/` and `src/datav2/`.

- **Hosting:** Cloudflare Workers only. Workers Builds builds and deploys the Worker on every push to `main` (build `pnpm build`, deploy `npx wrangler deploy`); it doesn't run on PR branches, so there are no preview deploys. The site no longer uses Vercel: no Vercel previews and no Vercel Analytics. `vercel.json` is a leftover; `public/_redirects` and `public/_headers` are the live redirects and headers. The adapter writes `dist/client/` (static assets) and `dist/server/` (Worker plus its generated `wrangler.json`). The asset layer's own `/path` -> `/path/` redirect is a 307, so `src/integrations/trailingSlashRedirects.ts` appends permanent 308 rules to the built `_redirects` (it fails the build past the 2000 static / 100 dynamic rule limits). Redirects for Worker-rendered paths (`/alliances/null`) live in `astro.config.mjs`, because `_redirects` only covers static assets. Keep the `assets_navigation_has_no_effect` compatibility flag in `wrangler.jsonc`: without it, browser page loads (`Sec-Fetch-Mode: navigate`) of any Worker-rendered path get the static 404 page without the Worker running. Test Worker routes with that header (plain curl doesn't send it): `curl -H 'Sec-Fetch-Mode: navigate' https://nomansskyrecipes.com/alliances/`.
- **Shipping:** work on a branch and open one PR per batch. BH's standing permission: the site bot squash-merges its own PR once `pnpm run build` passes (one merge per batch, no other pushes to `main`). Then wait for the Workers Builds run on the merge commit and verify live with browser-like headers (real browser User-Agent, `Sec-Fetch-Mode: navigate`, `Sec-Fetch-Dest: document`, `Accept: text/html`); plain curl can get different responses.
- **Blog posts** (`src/content/blog/`, branches `nms-writer/<slug>`) publish right away: no draft step (if a `draft` field is ever added, set `draft: false`), `pubDate` is today and never in the future, and there's no wait for outline approval. The other blog rules still apply (no two posts on this site share a `pubDate` unless BH says so; other game sites' dates don't matter; `updatedDate` no earlier than `pubDate`).
- **Portal addresses in posts:** write them as inline code with a `portal:` prefix, e.g. `` `portal:100104005005` `` (12 hex digits; spaces, dashes and colons are ignored). `renderPortalCodes` (`src/utils/portalGlyphs.ts`, called in `GuideLayout`) renders the game's glyph icons in three groups of four, the hex underneath and a copy icon button, the same markup as the alliance pages (`renderPortalAddressHtml` in `src/utils/portalGlyphs.ts`). In a table cell it uses smaller tiles. Put it at the end of a sentence or on its own line, since it renders as a block. A malformed address fails the build. Plain `` `100104005005` `` stays plain code. Frontmatter (FAQ answers, descriptions) isn't markdown, so write addresses there as plain hex.

### Running services

- **Dev server:** `pnpm run dev` — starts on `http://localhost:4321/`

### Standard commands

This project uses **pnpm 11+** (`packageManager` in `package.json`). See `package.json` scripts and `README.md` for the full list. Key commands:

| Task | Command |
|------|---------|
| Install | `pnpm install` |
| Lint | `pnpm run lint` |
| Type-check | `pnpm run type-check` |
| Build | `pnpm run build` |
| Dev server | `pnpm run dev` |
| After a game patch | `pnpm game-update` (see below) |

### Notes

- The ESLint config uses flat config format (`eslint.config.mjs`) with ESLint 9. The `lint` script uses `--ext` flags which work with the current setup.
- `pnpm-workspace.yaml` lists `allowBuilds` for `esbuild` and `sharp` (required for Astro image optimization under pnpm’s install-script policy).
- `pnpm run build` generates ~4,800+ static pages and takes ~25 seconds. This is expected.
- **Node.js:** Astro 7.4 requires `>=22.23.4`. Workers Builds uses **24.x**; `.nvmrc` is set to `24` for local parity.
- No environment variables or secrets are needed for development (the admin token is optional, see below).
- Item icons in `public/images/items/` are the game's PNGs, each with a committed WebP copy that pages display (wrap icon names in `toWebp()` from `src/utils/icons.ts`). Social previews, structured data, and the image sitemap keep the PNG URLs. `pnpm run data:sync` refreshes the WebP copies; after adding or replacing PNGs by hand, run `pnpm run data:icons` (or `pnpm run data:icons -- --all` for replaced files). The build fills in missing copies and warns.
- Internal links are written without a trailing slash in many places. A post-build step (`src/integrations/trailingSlashLinks.ts`) adds it in the HTML so clicks skip a 308 redirect.

### Shared tooling and game updates

- `scripts/seo-audit.mjs` and `scripts/game-update.mjs` are shared tooling: byte-identical copies of the same files in all six game-site repos (nms, dragonwilds, enshrouded, af, sn2, valheim). Don't edit them here. Change this site's behaviour in `site-tooling.config.mjs`; if a shared file has a bug, fix it and copy the same file to all six repos.
- **After a game patch:** run the nms-data-extractor first, then `pnpm game-update`. It checks the extractor output (`../nms-data-extractor`, or `NMS_EXTRACTOR_PATH` / `--source <dir>`), then runs data:check, data:sync, data:icons, the `test:*` scripts and check:all, the build, test:new-items, test:legacy-redirects and the SEO audit, stopping at the first failure. It ends with a summary of changed data files and the new.json counts, and commits nothing. `--list` shows the numbered steps, `--from N` resumes at step N after a fix, `--with <group>` adds an optional step group (none configured here yet), `--only`/`--skip <phases>` filter by phase, and `--dry-run` prints the commands without running them.

### Alliance directory (`/alliances`)

- The alliance pages are on demand, as are `/feedback/` and `/api/feedback/`. They use `@astrojs/cloudflare` with `export const prerender = false`, and every other page stays static.
- Storage is Cloudflare D1 database `nms-alliances`, bound as `ALLIANCES_DB` (`src/utils/alliancesDb.ts`, schema in `migrations/`). `astro dev` uses a local D1 copy under `.wrangler/`: create its tables once with `pnpm exec wrangler d1 migrations apply nms-alliances --local`. Never run a remote write against production data without BH's OK.
- Popular sort uses a running `page_views` total on each listing, incremented by a same-origin POST to `/alliances/views/` from the approved alliance page (not the directory, submit, admin, or edit pages). The raw counts are not shown publicly. The column was prefilled once from GA4 page views; after that the site is the source of truth, with no weekly bot job.
- Submissions are `pending` until approved at `/alliances/admin/`, which is gated by `ALLIANCES_ADMIN_TOKEN` (a Worker secret in production; put it in `.dev.vars` for dev, gitignored). Each new submission and edit request emails an alert through Nightmail (`src/utils/allianceNotify.ts`, `src/utils/nightmail.ts`, `NIGHTMAIL_API_KEY` Worker secret) from and to traveler@nomansskyrecipes.com, with subjects `[New alliance] <name>` and `[Alliance edit] <name>`, `replyTo` set to the submitter's contact when it is an email, and the admin review link. When a listing or an edit is approved in admin, the submitter gets a short approval email with the live `/alliances/<slug>/` link if their private contact (`alliances.contact`, or the edit's `proposed.contact`) is an email address; a failed send is logged and never blocks the approval. The old `ALERT_EMAIL` Cloudflare Email Sending binding and `ALLIANCES_ALERT_EMAIL` are no longer used. The legacy ntfy path still runs if `ALLIANCES_NTFY_TOPIC` is set, but it is left unset because ntfy.sh rate-limits shared Workers IPs.
- Anyone can suggest changes to a listing at `/alliances/<slug>/edit/`. Requests are stored in `alliance_edits` and reviewed in the admin page's Edits tab, which shows only the changed fields; applying one updates the listing but keeps its private contact.
- Addresses pasted into a listing's description (galactic coordinates like `0474:007C:01F1:0077`, or 12-digit portal codes with or without spaces, dashes or colons) get their glyphs rendered after the original text on the alliance page, server-side (`renderDescriptionWithGlyphs` in `src/utils/descriptionAddresses.ts`). The stored description is never changed. Coordinates convert with the wiki's formula (planet glyph 0). `pnpm run test:alliances` covers the formats and the false positives it must skip.
- Starter listings live in `src/utils/allianceSeeds.ts`. Load them with the "Load starter listings" button on the admin page (local or production). `pnpm run test:alliances` checks validation.
- `src/data/galaxies.json` (all 256 galaxy names and numbers) is generated from the Fandom wiki by `pnpm run data:galaxies`. The submit form and validation use it.
- The feedback form (`/feedback`) shares the alliance styles via the `.site-form` scope in `src/assets/css/alliances.css`. It posts to `/api/feedback/`, which rewrites the POST to `/feedback/` (`src/pages/feedback.astro`, `src/utils/feedback.ts`), which emails the message to traveler@nomansskyrecipes.com through Nightmail (`POST https://nightmail.dev/v1/emails/send`) with the `NIGHTMAIL_API_KEY` Worker secret (`.dev.vars` locally). Success redirects to `/feedback/?sent=1`; errors re-render the form with the typed values. Spam checks match the alliance submit form (honeypot `websiteConfirm`, `startedAt` under 3 seconds), and the `FEEDBACK_RATE_LIMITER` binding caps each IP at 5 posts a minute.
- In agent shells, Astro 7's `astro dev` tries to background itself and fails on Windows. Run `ASTRO_DEV_BACKGROUND=1 pnpm exec astro dev` instead.

### SEO

- **Titles and descriptions:** item pages get theirs from `buildItemMeta` in `src/utils/seo.ts` (`Name | [hint |] category | No Man's Sky Recipes`; the category is dropped past 60 characters). Descriptions are a fixed lead plus whole sentences of the in-game text, capped at 160 characters and never cut mid-word. List pages use `buildPaginatedMeta` and the category copy in `src/config/categories.ts`; other pages set `title`/`description` on `Layout`. Use `withSiteTitle()` for new titles.
- **Head tags:** `src/layouts/Layout.astro` writes canonical, OG and Twitter tags. og:image width/height come from the file in `public/` at build time; images narrower than 600px get a `summary` card.
- **JSON-LD:** `Layout` always emits Organization, WebSite and the VideoGame (`#game`), plus a WebPage unless the page passes its own page node. Pass `breadcrumbs` to `Layout` to get a BreadcrumbList that matches the visible `<Breadcrumbs>`. Item pages: `src/utils/itemPageSchema.ts` (ItemPage `about` the item and the game, BreadcrumbList, FAQPage for the FAQ shown on the page). Lists: `buildCollectionStructuredData` in `src/utils/structuredData.ts`. Blog posts: `src/utils/guideStructuredData.ts` (WebPage + BlogPosting, FAQPage only when the post shows a FAQ).
- **Don't** mark up crafting, refining or cooking as schema.org `Recipe`/`NutritionInformation` (that type is for food; Google can treat it as spammy structured data), and don't add `HowTo` (no rich results) or `SpeakableSpecification` (news publishers only). FAQPage only where the questions are visible.
- **Audit:** after `pnpm run build`, run `node scripts/seo-audit.mjs --out seo-report.json --vocab <schemaorg-current-https.jsonld>` (vocabulary from https://schema.org/version/latest/schemaorg-current-https.jsonld; optional). It checks titles, descriptions, OG tags, canonicals, h1s, sitemap/robots, JSON-LD against schema.org, internal links and click depth over `dist/client/`. It's a report and always exits 0. Its rules for this site (brand suffix, banned JSON-LD types, the on-demand `/alliances` routes, page types) live in `site-tooling.config.mjs`.

### Accessibility

- **Target:** WCAG 2.2 AA on every page type (plus cheap AAA wins). `/accessibility/` is the public statement (linked from the footer); keep its "known limitations" honest when things change, and don't claim full conformance.
- **Focus:** `main.css` has one unlayered `:focus-visible` style (3px `#facc15` outline). Don't remove focus indicators; `focus:outline-hidden` is fine only if a ring replaces it. Inside clipping containers (`overflow-*`, Tabulator) the outline is drawn inset automatically.
- **Item colour swatches:** never hard-code text colour on a game `Colour` background. Use `swatchStyle()` / `readableTextOn()` from `src/utils/contrast.ts`, and `bg-black/60 text-white` for amount badges on swatches.
- **Contrast:** body text >= 4.5:1 on the dark backgrounds (`text-gray-400` is the dimmest grey on `gray-800/900`; not `gray-500`). White-text buttons use `sky-700`/`#0369a1` or darker, not `sky-600`. Input borders need 3:1 (`border-sky-600`, `#0e7490` in `alliances.css`). Links inside sentences need an underline.
- **Targets:** interactive controls at least 24x24 CSS px (or spaced so a 24px circle doesn't touch a neighbour); primary controls 44px where it fits.
- **Structure:** one `<h1>` and no skipped heading levels; only `Sidebar.astro` renders `<main id="main-content">` (pages use `<div>`); ad slots (`NitroAd`) are not landmarks. Icons next to their own name get `alt=""`.
- **Widgets:** icon-only buttons need `aria-label`; search/filter result changes go to a `role="status"` region; dialogs (search, mobile drawer) trap Tab, close on Escape and return focus; nav flyouts are disclosure buttons (`aria-expanded`), not ARIA menus. Tabulator tables must call `applyTabulatorA11y()` (`src/utils/tabulatorA11y.ts`). `Accordion` takes `heading="h3"` for FAQ questions.
- **Check:** after `pnpm run build`, serve `dist/client` (`npx serve dist/client -l 4715`) and run `node axe.mjs` and `node manual.mjs` from `C:\Users\bradhave\Documents\workspace\game-sites\_output\a11y\nms\` (axe-core + Playwright from `_audit\tools`; keyboard flows, focus visibility, 320px reflow, text spacing, target size). For the alliance pages, run `ALLIANCES=1 node axe.mjs` against `astro dev` on the same port.
