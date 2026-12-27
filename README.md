# BriefReady

BriefReady turns unstructured client requests into clear, editable project briefs. It separates specific requirements from vague wording and missing decisions, while preserving exact source evidence for every Confirmed or Unclear finding.

## Architecture

- `src/engine/` contains deterministic, framework-independent segmentation, extraction, evidence validation, checklist, contradiction, and question-generation modules. `analyzeRequest()` is the public orchestration entry point and remains independent of React, Supabase, and external AI APIs.
- `src/components/` contains reusable controls, status labels, navigation, and layout primitives.
- `src/pages/` contains the New analysis, Analysis review, and Generated brief pages.
- `src/utils/` contains pure workspace state, export ports, source highlighting, History API routing (`router.ts`), and Supabase environment validation/client setup (`supabaseEnv.ts`, `supabaseClient.ts`).
- `src/styles/index.css` defines Tailwind CSS v4 integration, dark-theme design tokens, base typography, focus treatment, and print rules.
- `src/App.tsx` owns route synchronization, UI page selection, and application shell composition.
- `tests/` contains Node.js tests for the engine, UI SSR rendering, environment validation, routing, and the immutable Round 1 golden request fixture.

The React interface does not implement or change analysis rules. Every Confirmed or Unclear requirement must remain backed by exact validated evidence ("No quote, no claim"). Core analysis does not require an external LLM or AI API.

## Round 3 Architecture (In Progress)

Round 3 extends BriefReady for CodeUnited India 2026 (26–29 Dec 2026) with three commitments:

1. **Context-aware requirement analysis** (Phase 1 implemented) — optional `AnalysisContext` (`projectTypeOverride`, `domainProfile` for `general`/`ecommerce`/`saas`/`portfolio`/`event`, `currencyHint` for `INR`/`USD`/`GBP`/`EUR`, and separate-provenance `clarifications`), INR/`₹`/lakhs/crores budget parsing, `Razorpay`/`UPI`/`Vercel`/`Netlify`/`Cloudflare` recognition, normalized calendar-date and budget contradiction detection, implied-dependency review aids, stale-analysis warnings, and dual readiness (`initial` vs `after clarifications`). Original client requests remain immutable and clarifications are never treated as source quotes.
2. **Persistent project workspaces** (Phase 2 local guest repository + Phase 3 Supabase Auth & cloud repository implemented) — versioned `ProjectRecord` (`schemaVersion: 1`, UUID IDs, revision-checked updates), storage-agnostic async `ProjectRepository` interface (`src/utils/projectRepository.ts`), `LocalStorageProjectRepository` for guest mode, `SupabaseProjectRepository` for authenticated cloud mode (`supabase/migrations/001_phase3_projects.sql` with RLS), email/password Auth (`/auth/sign-in`, `/auth/sign-up`, `/auth/reset-password`), explicit guest-to-cloud migration (never auto-uploads, never deletes local copies), debounced serialized autosave (`AutosaveQueue`), conflict recovery, and `/projects` dashboard. *(Sharing, comments, and team roles are Phase 4 and not included yet.)*
3. **Team collaboration and controlled sharing** — server-enforced `viewer`, `commenter`, and `editor` roles backed by PostgreSQL Row Level Security (RLS) and audited access policies.

### Modes & Hosting

- **Local guest mode:** When `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` are unset, BriefReady runs in local guest mode with no cloud dependency.
- **Routing:** Dependency-free History API router supporting `/`, `/projects`, `/projects/:id/review`, `/projects/:id/brief`, and `/share/:token` with Vercel SPA fallback (`vercel.json`).
- **Dependencies:** `@supabase/supabase-js` is added as the sole additional runtime dependency for Supabase Auth and PostgreSQL access.

### Environment Variables

Copy `.env.example` to `.env.local` for cloud integration:

```env
VITE_SUPABASE_URL=
VITE_SUPABASE_ANON_KEY=
```

Only public client variables belong in `VITE_*`. Never expose or commit Supabase service-role or secret keys (`sb_secret_*`) in frontend code.

### Security Requirements

- Never rely solely on frontend checks for permissions; enforce `owner`, `editor`, `commenter`, and `viewer` access server-side with PostgreSQL RLS.
- Never commit real credentials or `.env.local`.
- Validate persisted payloads and re-validate all evidence quotes against the immutable `originalRequest` on load.

## Development

Install dependencies with `npm install`, then use:

```sh
npm run dev      # Start the Vite development server
npm test         # Run the deterministic engine and golden request suites
npm run build    # Type-check and create a production build
npm run lint     # Run Oxlint
npm run preview  # Preview the production build
```

Tailwind CSS v4 is integrated through `@tailwindcss/vite`; the CSS entry imports `tailwindcss` directly. No Tailwind v3 configuration is used.
