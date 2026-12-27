# Development rules

- Use strict TypeScript and keep types explicit at application boundaries.
- Make no unsupported claims about client requests or project requirements.
- Validate every evidence quote against the exact original request text ("No quote, no claim").
- Keep original client requests immutable; record client clarifications with separate provenance.
- Keep the deterministic analysis engine (`src/engine/`) independent of the UI, Supabase, and external AI APIs.
- Do not require an external LLM or AI API for core application use.
- Avoid unnecessary dependencies; justify additions in the project documentation.
- Never replace working functionality without explaining why the replacement is needed.

## Round 3 architecture and security rules

- The earlier MVP restriction against backend/database integration is superseded for CodeUnited India 2026 Round 3 (26–29 Dec 2026) by persistent workspaces, team collaboration, and controlled sharing backed by Supabase Auth (email/password) and Supabase PostgreSQL.
- Preserve local guest workspace mode when Supabase environment variables are absent so the core deterministic workflow runs without cloud credentials.
- Never place Supabase service-role credentials or secret keys (`sb_secret_*`) in frontend code or `VITE_*` environment variables.
- Never commit real credentials; only commit `.env.example`.
- Never rely solely on frontend UI checks for authorization. Every project read, write, comment, and share operation must be authorized server-side via PostgreSQL Row Level Security (RLS) and audited database policies/RPCs.
- Enforce collaboration role boundaries server-side: `viewer`, `commenter`, and `editor` (plus project `owner`).
- Validate persisted and shared data shapes and re-validate every evidence quote against `originalRequest` on load.
