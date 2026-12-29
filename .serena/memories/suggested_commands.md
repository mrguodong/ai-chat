# Commands

npm scripts (`package.json`): `dev`, `build`, `start`, `lint`, `test` (= `vitest run`, preceded by `pretest` = `prisma generate`), `test:watch`, `db:generate`, `db:migrate` (= `prisma migrate dev`), `probe`, `probe:module`.
No `test:e2e` yet (Playwright not installed).

Other:
- Typecheck: `npx tsc --noEmit`
- Single test file: `npx vitest run src/lib/db`
- `probe` / `probe:module` call the REAL token endpoint and LLM API with the credentials in `.env.local`; run only when asked or when verifying integration.

## Windows / PowerShell quirks
- Shell is PowerShell 5.1: no `&&`/`||`; chain with `;`. Native-command stderr can set a non-zero exit code even on success.
- `Set-Content -Encoding utf8` writes a BOM; strip it for JSON files (BOM breaks `package.json` parsing in some tools). Prefer `node -e` to edit JSON.
- Git remote uses the SSH host alias `github-mrguodong` (see `~/.ssh/config`); repo-local git identity is `mrguodong`; never change `--global` git config.
- Commit trailer: `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.
