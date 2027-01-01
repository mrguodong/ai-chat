import { defineConfig, devices } from "@playwright/test";

const APP_PORT = 3102;
const FAKE_LLM_PORT = 3103;

export default defineConfig({
  testDir: "./e2e",
  // One worker: the tests share one database and one fake LLM server.
  workers: 1,
  fullyParallel: false,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: `http://localhost:${APP_PORT}`,
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      command: "node e2e/fake-llm-server.mjs",
      url: `http://localhost:${FAKE_LLM_PORT}/__health`,
      env: { FAKE_LLM_PORT: String(FAKE_LLM_PORT) },
      reuseExistingServer: false,
    },
    {
      // A production build against its own database and the fake LLM. The values below are dummies:
      // process env takes precedence over .env.local, so the real credentials are never used here.
      command: "node e2e/reset-db.mjs && npx prisma migrate deploy && npm run build && npm run start -- -p " + APP_PORT,
      url: `http://localhost:${APP_PORT}`,
      timeout: 300_000,
      reuseExistingServer: false,
      env: {
        DATABASE_URL: "file:./e2e.db",
        CISCO_CLIENT_ID: "e2e-client-id",
        CISCO_CLIENT_SECRET: "e2e-client-secret",
        CISCO_OPENAI_APP_KEY: "e2e-app-key",
        CISCO_BRAIN_USER_ID: "e2e-user-id",
        LLM_ENDPOINT: `http://localhost:${FAKE_LLM_PORT}`,
        LLM_TOKEN_URL: `http://localhost:${FAKE_LLM_PORT}/token`,
      },
    },
  ],
});
