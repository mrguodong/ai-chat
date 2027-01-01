# ai-chat

A general-purpose AI chatbot web app that runs locally. Answers stream in as they are generated, and conversations are saved so you can resume them later. The UI is in Japanese.

Stack: TypeScript, Next.js (App Router), Tailwind CSS + shadcn/ui, SQLite + Prisma, Vitest, Playwright. The LLM is an internal Azure OpenAI-compatible API, called server-side only.

## Setup

Requires Node.js and npm.

```
npm install
cp .env.example .env.local     # then fill in the four CISCO_* values
npx prisma migrate deploy      # creates the SQLite database (dev.db)
npm run dev                    # http://localhost:3000
```

`.env.local` holds secrets and is git-ignored. Only `.env.example` (keys without values) is committed.

| Variable | Required | Default |
|---|---|---|
| `CISCO_CLIENT_ID`, `CISCO_CLIENT_SECRET` | yes | |
| `CISCO_OPENAI_APP_KEY`, `CISCO_BRAIN_USER_ID` | yes | |
| `LLM_DEPLOYMENT` | no | `gpt-5-nano` |
| `LLM_API_VERSION` | no | `2025-04-01-preview` |
| `LLM_ENDPOINT` | no | `https://chat-ai.cisco.com` |
| `LLM_TOKEN_URL` | no | `https://id.cisco.com/oauth2/default/v1/token` |
| `DATABASE_URL` | no | `file:./dev.db` |

## Commands

| Command | Purpose |
|---|---|
| `npm run dev` | Development server |
| `npm run build` / `npm start` | Production build / run |
| `npm run lint` | ESLint |
| `npm test` | Vitest (unit and integration; runs `prisma generate` first) |
| `npm run test:e2e` | Playwright E2E (first time: `npx playwright install chromium`) |
| `npm run db:migrate` | Create a new migration during development |
| `npm run probe`, `npm run probe:module` | Check connectivity to the real LLM API |

## Tests

- **Vitest** covers the LLM module, chat service and HTTP handler, history, and UI logic, using a real SQLite test file.
- **Playwright** runs the app on port 3102 with its own database (`e2e.db`) against a fake LLM server on port 3103. It never calls the real API and uses dummy credentials. Stop `npm run dev` before running it, since both use `.next`.

## More

- `CLAUDE.md`: specification and conventions.
- `TODO.md`: progress and open questions.
