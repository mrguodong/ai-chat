# src/lib/chat

`service.ts` (use case, no HTTP), `handler.ts` (Request -> Response), `runtime.ts` (lazy production wiring, not unit-tested; verified by running the app), route at `src/app/api/chat/route.ts`.

## Non-obvious behavior
- Layering: `startChat` validates and saves the user message BEFORE returning the event stream, so bad input becomes a proper 400/404 instead of a mid-stream error. Streaming problems are `error` events with HTTP 200.
- Assistant message is saved only after the LLM stream completes with non-blank text; any failure, drop, abort or consumer-cancel discards it (user message stays).
- Abort (client gone): stream ends silently, nothing logged/reported. Request `signal` is passed to the LLM; response-body `cancel()` calls `events.return()` (not awaited, the signal unblocks a pending LLM wait).
- Wire format is NDJSON, pull-based `ReadableStream` with `highWaterMark: 0` so events are produced only when the client reads (real streaming; tested with a gated LLM).
- Clients only get error codes. Real causes go to the `onError` sink (name + message only). Tests assert no leakage of messages/paths/env names.
- Next.js 16 with Cache Components forbids `dynamic`/`revalidate` exports in route files; POST is dynamic by default, so `route.ts` has no segment config.
- Full conversation history is sent to the LLM (no cap yet; open question in `TODO.md`).
- Manual check: run `npx next dev -p 3101`, `curl.exe -sN -X POST ... --data-binary "@body.json"` (write the JSON body to a file; PowerShell quoting breaks inline JSON). This hits the real LLM and writes to `dev.db`.
