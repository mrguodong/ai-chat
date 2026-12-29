# src/lib/db

`history.ts`: `createHistoryRepository(prisma, { now })` -> create/list/get conversations, `addMessage`. Schema in `prisma/schema.prisma` (`Conversation`, `Message`).

## Non-obvious behavior
- Messages are ordered by autoincrement `id`, NOT `createdAt` (timestamps can tie or go backwards). A test covers the clock-moves-backwards case.
- `addMessage` runs in one transaction: it touches `Conversation.updatedAt` via `updateMany` (count 0 -> `HistoryError('not_found')`) and then creates the message, so no message is stored for a missing conversation.
- Message content is stored verbatim (no trim); blank/whitespace-only content and roles other than `user`/`assistant` -> `HistoryError('invalid')`. `role` is a plain string column (SQLite has no enums), validated here.
- Conversation `title` is nullable; blank titles normalize to `null`. How titles get chosen and whether conversations can be deleted are undecided (see `TODO.md`).
- `listConversations` orders by `updatedAt` desc, then `createdAt`, then `id`.
- Production client: `client.ts` `getPrisma()` (singleton on `globalThis` for dev hot reload; `DATABASE_URL`, default `file:./dev.db` relative to cwd = repo root).

## Testing
- `tests/helpers/test-db.ts` `createTestDatabase()` creates a temp SQLite file, applies every `prisma/migrations/*/migration.sql`, and hands out Prisma clients; call `cleanup()` in `afterEach` (disconnects first; required on Windows).
