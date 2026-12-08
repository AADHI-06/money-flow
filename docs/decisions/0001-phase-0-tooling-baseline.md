# 0001 — Phase 0 tooling baseline

- **Status:** Accepted (2026-11-24, with Phase 0 approval)
- **Date:** 2026-11-24
- **Area:** tooling

## Context

Phase 0 scaffolds the approved stack (`docs/DECISIONS.md` items 1–4). The
current releases of several tools differ from older conventions, so these
choices need to be on record. None of them changes the approved architecture,
database, accounting semantics, or access model.

## Decision

1. **Next.js 16.4 with the `create-next-app` defaults kept**:
   - Turbopack, with Tailwind loaded through `@tailwindcss/turbopack`. There
     is no PostCSS config.
   - `cacheComponents: true` and `partialPrefetching: true`. Request-time
     data (cookies, session) must render behind `<Suspense>`. Cached data
     must never cross users or workspaces; prefer no caching for financial
     reads until a caching policy is documented.
   - Middleware is called **Proxy** (`src/proxy.ts`) in Next.js 16. It is
     not created in Phase 0. Phase 1 adds it for Supabase session refresh
     only. Authorization stays in server code and RLS, never in the proxy.
2. **shadcn/ui with the default `base-nova` style**. This builds components
   on **Base UI** (`@base-ui/react`) rather than Radix, and uses the `cn`
   package (it replaces `clsx` and `tailwind-merge`). Components compose with
   the `render` prop instead of `asChild`. `shadcn` is a dev dependency
   because its stylesheet is imported at build time.
3. **Theming via `next-themes`** (class strategy, `system` default). All
   colours are CSS variables in `src/app/globals.css`.
4. **Vitest 5 without `@vitejs/plugin-react`**. The plugin's optional Babel
   peer chain conflicts with shadcn's Babel 7 dependencies. Vite 8 handles
   JSX through oxc and tsconfig paths natively, so neither plugin is needed.
   `@types/node` is pinned to `^22` to match the Node 22 runtime.
5. **Playwright** runs against `next start` by default, with desktop and
   mobile Chromium projects.
6. **TypeScript** runs in `strict` mode, plus `noUncheckedIndexedAccess`,
   `noImplicitOverride`, `noImplicitReturns` and
   `noFallthroughCasesInSwitch`. Target is `ES2022`, so `bigint` literals are
   available for paise arithmetic.
7. **Lazy environment validation** (Zod). Supabase client factories validate
   variables on first use, not at import time, so the app builds and runs
   before a Supabase project exists.

## Alternatives considered

- **Disable `cacheComponents`**. That is simpler, but it diverges from the
  framework default and from the bundled docs. It can be revisited before
  Phase 3 if the caching model complicates authorization.
- **shadcn with Radix (`--base radix`)**. This also works. It was not chosen
  because it departs from the current shadcn default and gives no
  functional benefit.
- **Force-install `@vitejs/plugin-react`** with `--legacy-peer-deps`. Rejected
  because it hides a real peer conflict.

## Consequences

- Contributors must read the Next.js 16 docs bundled in
  `node_modules/next/dist/docs/` (see `AGENTS.md`), not older Next.js
  material.
- Pages that read the session must use Suspense boundaries.
- `npm audit` reports moderate advisories in `shadcn` CLI transitive
  dependencies (`ts-morph` → `minimatch`). These are dev-only and not shipped
  to the browser. Re-check when shadcn updates.

## Migration plan

No data is involved. To reverse a choice, change the config in
`next.config.ts`, `components.json` or `vitest.config.mts` and re-run
`npm run check`, `npm run build` and `npm run test:e2e`.
