# Conventions

## Language
- UI text Japanese; code, comments, identifiers, commits, PR text English.

## Design patterns used throughout
- Dependency injection at external boundaries instead of test flags: `fetch`, `now`, `getToken`, and the Prisma client are parameters (`createTokenProvider`, `createLlmClient`, `createHistoryRepository`). No `if (testMode)`; no test-only values in production code.
- Factory functions returning plain objects/interfaces, not classes (exception: error classes).
- Typed errors with a stable discriminator: `LlmError.status`, `HistoryError.code` (`not_found` | `invalid`). Error messages contain only status / variable names, never values or secrets (tests assert this).
- Repositories return plain domain types, not Prisma model types.
- Validate at the boundary and fail loudly; do not swallow errors.

## Tests (strict; see `CLAUDE.md` for full rules)
- Red -> Green -> Refactor; confirm the Red run before implementing.
- Tests are colocated (`x.ts` / `x.test.ts`); shared helpers in `tests/helpers/`.
- No mocks of what we own. Allowed fakes: a local HTTP server speaking the real wire format (used with the real `openai` SDK in `client.test.ts`), and an injected `fetch` for the token endpoint. DB tests use a real temp SQLite file with the real migrations.
- After writing logic, mutation-check by hand: break the implementation one way at a time and confirm a test fails; add a test for any surviving non-equivalent mutant.
- Cover boundaries and failures (expiry edges, 4xx/5xx, dropped streams, empty/blank input).

## Libraries
- Before writing code that uses a library, check its current docs (Context7); several versions here behave differently from older docs.
