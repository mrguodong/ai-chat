# UI (Next.js client side)

- Screen: `src/app/page.tsx` renders `ChatApp` (`src/components/chat/chat-app.tsx`, client component) = `ConversationList` (left) + `MessageList` + `Composer`.
- Logic lives outside React so it is unit-tested with Vitest (no jsdom installed):
  - `src/lib/chat/client.ts`: `sendMessage()` async generator over the NDJSON stream, `listConversations()`, `getConversation()`; `ChatRequestError(code, status?)`; injected `fetch`. Abort is rethrown as-is (AbortError), other failures become codes `network` / `stream_interrupted` / `invalid_stream` / `invalid_response` or the server's error code.
  - `src/lib/chat/chat-state.ts`: `chatReducer` (select/new/submit/event/failure/cancel) and `errorMessage(code)` (Japanese; unknown codes -> generic, code never shown).
- Partial answers are dropped from the screen on failure/cancel (same rule as the server). Resend sends the same text again (duplicates the question in history; open question in TODO.md).
- Composer: Enter sends, Shift+Enter newline, Enter during IME composition (`nativeEvent.isComposing`) does not send.
- Assistant answers render as Markdown (`src/components/chat/markdown.tsx`, react-markdown + remark-gfm; tested with `renderToStaticMarkup`, so Vitest also includes `*.test.tsx`). LLM output is untrusted: raw HTML is shown as text, unsafe URLs dropped, images disallowed. User messages stay plain text.
- E2E (`e2e/chat.spec.ts`, Playwright, 11 tests): the app runs against `e2e/fake-llm-server.mjs` via the existing `LLM_ENDPOINT`/`LLM_TOKEN_URL` env (no test branches in app code). Message markers `[slow]` `[cut]` `[md]`; `POST /__control {failNext:n}`; `GET /__state`. Next's own `role=alert` route announcer exists: select the chat error banner with `[role=alert]:not(#__next-route-announcer__)`.
- shadcn/ui: `components.json` (base-nova, Base UI based, not Radix). `src/lib/utils.ts` re-exports `cn` from the `cn` npm package (published by the shadcn org). Add components with `npx shadcn@latest add <name>`; delete ones that stay unused.
- ESLint (react-hooks) forbids synchronous setState in an effect body: load data with `.then` callbacks + a `cancelled` flag.
- Real-run check: start `npx next dev -p 3101` (verify the port is free, kill only that listener's tree afterwards); `.env.local` is needed for the LLM; run `npx prisma migrate deploy` if `dev.db` is missing. Playwright MCP can drive it (screenshots must be saved under the project dir, e.g. `.playwright-mcp/`).
