# Finance Tracker & Splitter — Project Conventions

## Privacy — this repo is public

- **Never write the household's real financial data into this repo.** That means
  balances, income, spending totals, amounts owed, forecasts, transactions, and
  any analysis or learnings drawn from them
- This covers everything that can be published: code, comments, tests, fixtures,
  docs, PRDs, screenshots, branch names, commit messages, PRs and issues
- Use made-up names, merchants and amounts in examples and tests. Never copy
  them from the live database or a real statement
- Financial analysis goes in the chat reply. If it needs saving, save it outside
  the repo, in the operator's private notes; ask where if you don't know. A
  gitignored folder inside the repo is not a substitute
- Before committing or opening a PR, check the diff for real figures. If you find
  any, including ones already committed, stop and tell the operator
- Being asked to "document this" is not permission to put real data here

## Tech Stack

- **Language**: TypeScript (strict mode) throughout
- **Frontend**: React 19 + Vite + Tailwind CSS + shadcn/ui
- **Backend**: Hono (lightweight HTTP framework)
- **Client-Server Communication**: tRPC (end-to-end type safety)
- **Database**: SQLite + Drizzle ORM
- **Package Manager**: pnpm
- **Monorepo**: pnpm workspaces

## Project Structure

```
finance-tracker/
├── packages/
│   ├── client/          # React SPA (Vite)
│   ├── server/          # Hono API server
│   └── shared/          # Shared types, constants, enums
├── test/
│   └── test_data/       # Sample CSV files (Amex, TD)
├── .documentation/
│   └── SOP/             # Standard operating procedures
├── CLAUDE.md            # This file
└── README.md            # Product overview and setup
```

## Code Conventions

### TypeScript
- Strict mode enabled in all packages (`"strict": true`)
- No `any` types — use `unknown` and narrow
- Prefer `interface` for object shapes, `type` for unions/intersections
- Use barrel exports (`index.ts`) in shared package only

### Database
- All tables must include `created_at` and `updated_at` timestamp columns
- Use Drizzle ORM for all database interactions — no raw SQL
- IDs are auto-incrementing integers
- Migrations managed through Drizzle Kit: `pnpm db:generate` then `pnpm db:migrate`
- **Never edit a migration file that has been applied** — not even a comment.
  The ledger stores a sha256 of the file's contents, so any change makes drizzle
  treat it as a new, unapplied migration and try to replay it.
- Back up the database before migrating (`backups/` is gitignored)
- If `db:migrate` tries to replay an old migration, the ledger
  (`__drizzle_migrations`) has drifted from `drizzle/meta/_journal.json` —
  usually because a migration was applied by hand. Run `pnpm db:repair-ledger`
  to see the gap and `--apply` to close it. It writes ledger rows only; it never
  runs SQL, so the schema must already match.

### API
- All client-server communication goes through tRPC routers
- Routers organized by domain: `lineItems`, `categories`, `reports`, `statements`, `users`, `rules`, `suggestions`, `settlements`
- Input validation via Zod schemas on tRPC procedures
- `lineItems.update` blind-spreads its input into `.set()` — the Zod schema is
  the only thing keeping it safe. Never widen it to server-owned columns.

### Frontend
- shadcn/ui for base components, Tailwind for custom styling
- Two-page layout: Workspace (primary) and Reports
- Keep pages self-contained — minimal routing complexity
- Use tRPC React Query hooks for data fetching

### Configuration
- `process.env` is read **only** in `packages/server/src/lib/config.ts`
- `.env` lives in `packages/server/`, not the repo root (paths are cwd-relative)
- Secrets stay server-side; the client learns whether a feature is on via a
  tRPC query, never the key itself

### Rules
- Pattern matching is case- **and whitespace-**insensitive; both sides go through
  `normalizeForMatch` (`packages/shared/src/matching.ts`). Statement descriptions
  are fixed-width dumps (`"RIVER BOOKS        SPRINGFIELD"`) but every UI
  collapses that whitespace, so a raw `includes()` fails silently on patterns the
  operator sees as correct. Never compare a pattern to a description directly.
- See `.documentation/SOP/rule-engine.md`

### Statement import
- Format is detected from content (`packages/server/src/parsers/profiles.ts`);
  a file that yields zero rows is an error, never an empty statement
- Dedupe is **count-aware**: per fingerprint, insert `max(0, k − n)`. Never
  "skip if exists" — identical same-day transactions are real (the same thing bought twice)
- See `.documentation/SOP/csv-formats.md`

### AI suggestions
- TypeSafe Jev suggests a category and personal/shared for pending items
- Suggestions are *shadow* values, materialized only on accept; rules always win
- Whether a ghost is live is **derived** (`hasShadowCategory`/`hasShadowSplit` in
  `shared`), never stored — a manual edit hides it with no dismissal code
- Confirming a suggestion never sets an override flag (those mean "a human
  decided"); provenance lives in `suggestion_status`/`suggestion_model`
- See `.documentation/SOP/ai-suggestions.md`

### Reports and settlement
- A snapshot holds facts about **one month's items**; anything spanning months
  (settlement status, outstanding, run rate, anomaly baselines) is derived at
  view time, never stored in it
- "Report outdated" is a **diff of numbers** against a live `computeReport`,
  never `updated_at` vs `generatedAt` — bulk touches change timestamps only
- Lifecycle stages and flags are derived (`services/monthStatus.ts`), never stored
- Settlement amounts are recomputed server-side from month status; the client
  only picks months and enters transfers
- See `.documentation/SOP/report-generation.md` and `settlement.md`

### General
- No authentication — users are named participants, not authenticated accounts
- Single operator model — one person uses the system at a time
- Financial amounts stored as `real` (floating point) — acceptable for household tracking
- Dates stored as ISO 8601 strings in the database
