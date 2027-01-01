# src/lib/chat

`service.ts` (use case, no HTTP), `handler.ts` (POST /api/chat: Request -> Response), `conversations.ts` (GET list/get handlers), `title.ts` (title from first message), `runtime.ts` (lazy production wiring `getChatService`/`getHistory`, not unit-tested; verified by running the app). Routes: `src/app/api/chat/route.ts`, `src/app/api/conversations/route.ts`, `src/app/api/conversations/[id]/route.ts`.

## Non-obvious behavior
- Layering: `startChat` validates and saves the user message BEFORE returning the event stream, so bad input becomes a proper 400/404 instead of a mid-stream error. Streaming problems are `error` events with HTTP 200.
- Assistant message is saved only after the LLM stream completes with non-blank text; any failure, drop, abort or consumer-cancel discards it (user message stays).
- Abort (client gone): stream ends silently, nothing logged/reported. Request `signal` is passed to the LLM; response-body `cancel()` calls `events.return()` (not awaited, the signal unblocks a pending LLM wait).
- Wire format is NDJSON, pull-based `ReadableStream` with `highWaterMark: 0` so events are produced only when the client reads (real streaming; tested with a gated LLM).
- Clients only get error codes. Real causes go to the `onError` sink (name + message only). Tests assert no leakage of messages/paths/env names.
- Next.js 16 with Cache Components forbids `dynamic`/`revalidate` exports in route files; POST is dynamic by default, so `route.ts` has no segment config.
- GET route handlers are PRERENDERED at build time under Cache Components unless they read request-time data. The two GET route files call `await connection()` (from `next/server`) before delegating; check `npm run build` output shows `ƒ` (not `○`) for any new GET route. Handlers also send `Cache-Control: no-store`.
- `handler.ts` stream: the client can cancel while a `pull` is awaiting the next event (it reads `done`, then closes). A `cancelled` flag set in `cancel()` makes `pull` stop touching the controller afterwards; otherwise the server logged a bogus `Controller is already closed`. Found by E2E, covered by two handler tests (the test must let the server start waiting before cancelling).
- Titles: a NEW conversation is titled with `deriveTitle(firstMessage)` (30 graphemes via `Intl.Segmenter`, whitespace collapsed, `…` when cut); existing titles are never changed; legacy conversations may have `title: null`.
- Dynamic route params in Next 16 are a Promise: `{ params: Promise<{ id: string }> }`.
- Full conversation history is sent to the LLM (no cap yet; open question in `TODO.md`).
- Manual check: run `npx next dev -p 3101`, `curl.exe -sN -X POST ... --data-binary "@body.json"` (write the JSON body to a file; PowerShell quoting breaks inline JSON). This hits the real LLM and writes to `dev.db`.
