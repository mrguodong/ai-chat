# Tech stack

- Node v26, npm (lockfile committed). TypeScript strict. Next.js 16.5.3 (App Router, `src/`, alias `@/*`), React 19, Tailwind CSS 4, ESLint 10.
- Tests: Vitest 5 (`vitest.config.mts`, includes `src/**/*.test.ts` and `tests/**/*.test.ts`). Playwright and shadcn/ui are planned, NOT installed yet.
- DB: Prisma 7.10.1 + SQLite via `@prisma/adapter-better-sqlite3`; client generated to `src/generated/prisma` (import `@/generated/prisma/client`).
- LLM SDK: `openai` (`AzureOpenAI`).

## Pins that matter (each was a real install failure)
- `typescript` must stay `^5`: TS 7 conflicts with `eslint-config-next` (peer `<6.1`).
- `@types/node` `^26` (Vitest 5 needs `>=24`; `^20` breaks the install).
- `prisma` (CLI) must be `7.10.1` to match `@prisma/client`; npm `latest` for the CLI is 8.x and mismatches.
- `better-sqlite3` pinned to `12.11.1` to dedupe with the adapter's own dependency (a second version means two native builds).
- `package.json` must NOT have `"type": "commonjs"`: it breaks Next's ESM sources. Config files that need ESM use `.mts`/`.mjs`.
- Prisma 7: `migrate dev` does not run `generate`; `datasource.url` is set in `prisma.config.ts`, not in `schema.prisma`.
