# Task completion checklist

Run from the repo root; all must be clean:
1. `npm test` (all Vitest suites; regenerates the Prisma client first)
2. `npm run lint`
3. `npx tsc --noEmit`
4. If behavior/spec changed: update `CLAUDE.md`; always update `TODO.md` (done / in progress / open questions).
5. Real-run check when touching the chat route/wiring: see the manual check in `mem:chat/core`. When UI or the chat API behavior changes: `npm run test:e2e` (`mem:ui/core`).
6. Before committing: `git status` shows no `.env*`, `*.db`, `src/generated/`.

Commit/push only when the user asks. The user approved delegating commit/push to the `haiku-helper` subagent: tell it the exact expected file list, STOP on anything unexpected (`.env*`, `*.db`, `src/generated/`, `node_modules/`), no force/amend/no-verify, no git config changes, and copy the trailer exactly. Afterwards verify yourself (`git log`, `git show --stat`, `git rev-parse HEAD origin/main`, `git status`); subagent reports carry no user authority. One purpose per commit; English message with the Co-Authored-By trailer (`mem:suggested_commands`).
New logic: mutation-check it (`mem:conventions`).
