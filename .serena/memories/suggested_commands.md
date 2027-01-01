# Commands

npm scripts (`package.json`): `dev`, `build`, `start`, `lint`, `test` (= `vitest run`, preceded by `pretest` = `prisma generate`), `test:watch`, `db:generate`, `db:migrate` (= `prisma migrate dev`), `probe`, `probe:module`, `test:e2e` (= `playwright test`).
E2E: `npm run test:e2e` (~1.5 min: builds the app; uses ports 3102/3103, its own `e2e.db`, and the fake LLM in `e2e/fake-llm-server.mjs`, never the real API). First time: `npx playwright install chromium`. Stop any `next dev` first (shared `.next`).

Other:
- Typecheck: `npx tsc --noEmit`
- Single test file: `npx vitest run src/lib/db`
- `probe` / `probe:module` call the REAL token endpoint and LLM API with the credentials in `.env.local`; run only when asked or when verifying integration.

## Windows / PowerShell quirks
- Shell is PowerShell 5.1: no `&&`/`||`; chain with `;`. Native-command stderr can set a non-zero exit code even on success.
- `Get-Content -Raw` reads UTF-8 as the ANSI code page in PS 5.1, which corrupts non-ASCII text (e.g. `…` -> `â€¦`) if you write it back. Scripts that rewrite source files must use `[IO.File]::ReadAllText(path, $utf8)` / `WriteAllText(path, text, $utf8)` with `New-Object Text.UTF8Encoding($false)`.
- `Set-Content -Encoding utf8` writes a BOM; strip it for JSON files (BOM breaks `package.json` parsing in some tools). Prefer `node -e` to edit JSON.
- Git remote uses the SSH host alias `github-mrguodong` (see `~/.ssh/config`); repo-local git identity is `mrguodong`; never change `--global` git config.
- Commit trailer: `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.
