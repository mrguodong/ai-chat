# ai-chat: core

Japanese-UI general-purpose AI chat web app (Next.js, local-only). Spec of record: `CLAUDE.md` (Japanese, always loaded). Progress/open questions: `TODO.md` (update it in the same commit as the work).

## Source map
- `src/lib/llm/`: internal-LLM access (token, config, streaming client). Details: `mem:llm/core`.
- `src/lib/db/`: conversation/message persistence on Prisma+SQLite. Details: `mem:db/core`.
- `src/lib/chat/`: chat use case (`service.ts`), HTTP handler (`handler.ts`), production wiring (`runtime.ts`). Details: `mem:chat/core`, `mem:ui/core`.
- `src/app/`: Next.js App Router. `api/chat/route.ts` exists; pages are still the scaffold (UI not built yet, see `TODO.md`).
- `prisma/`: schema + migrations. `src/generated/prisma` is generated and gitignored.
- `scripts/probe-*.ts`: manual checks against the REAL internal API (need `.env.local`).
- `tests/helpers/`: shared test utilities (real temp SQLite DB).

## Project-wide invariants
- Secrets live only in `.env.local` (gitignored). Never print, log, or put them in error messages; errors carry variable names / HTTP status only.
- LLM calls are server-side only; no `NEXT_PUBLIC_` for these values.
- A stream that ends or drops before completion is an error and the partial assistant reply is NOT saved (user message stays).
- Next.js here is v16: `AGENTS.md` says to read `node_modules/next/dist/docs/` before writing Next code; do not rely on memory of older versions.
- Environment: Windows + PowerShell, repo inside OneDrive. Git `LF will be replaced by CRLF` warnings are harmless.

## More
- Stack versions and pins: `mem:tech_stack`
- Commands (incl. Windows/PowerShell quirks): `mem:suggested_commands`
- Code/test conventions: `mem:conventions`
- Definition of done: `mem:task_completion`
