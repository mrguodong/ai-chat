// Connectivity probe for the internal LLM API. Never prints tokens or secrets.
// Run: npx tsx --env-file=.env.local scripts/probe-llm.ts
import { AzureOpenAI } from "openai";

const env = (name: string, fallback?: string): string => {
  const v = process.env[name] ?? fallback;
  if (!v) throw new Error(`Missing env var: ${name}`);
  return v;
};

const TOKEN_URL = "https://id.cisco.com/oauth2/default/v1/token";
const endpoint = env("LLM_ENDPOINT", "https://chat-ai.cisco.com");
const deployment = env("LLM_DEPLOYMENT", "gpt-5-nano");
const apiVersion = env("LLM_API_VERSION", "2025-04-01-preview");

async function getToken(): Promise<string> {
  const basic = Buffer.from(
    `${env("CISCO_CLIENT_ID")}:${env("CISCO_CLIENT_SECRET")}`,
  ).toString("base64");
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: {
      Accept: "*/*",
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: `Basic ${basic}`,
    },
    body: "grant_type=client_credentials",
  });
  const body = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    expires_in?: number;
    error?: string;
  };
  if (!res.ok || !body.access_token) {
    throw new Error(`Token request failed: HTTP ${res.status} ${body.error ?? ""}`);
  }
  console.log(`[1] token OK (expires_in=${body.expires_in}s)`);
  return body.access_token;
}

async function main() {
  const token = await getToken();

  const client = new AzureOpenAI({
    endpoint,
    apiKey: token,
    apiVersion,
    deployment,
  });
  const user = JSON.stringify({
    appkey: env("CISCO_OPENAI_APP_KEY"),
    user: env("CISCO_BRAIN_USER_ID"),
  });
  const messages = [
    { role: "user" as const, content: "Reply with exactly one word: pong" },
  ];

  // [2] non-streaming, default temperature
  try {
    const r = await client.chat.completions.create({ model: deployment, messages, user });
    console.log(`[2] chat (no temperature) OK: ${JSON.stringify(r.choices[0]?.message?.content)}`);
  } catch (e) {
    console.log(`[2] chat (no temperature) FAILED: ${describe(e)}`);
  }

  // [3] temperature=0 as in the reference implementation
  try {
    const r = await client.chat.completions.create({ model: deployment, messages, user, temperature: 0 });
    console.log(`[3] temperature=0 OK: ${JSON.stringify(r.choices[0]?.message?.content)}`);
  } catch (e) {
    console.log(`[3] temperature=0 FAILED: ${describe(e)}`);
  }

  // [4] streaming
  try {
    const stream = await client.chat.completions.create({ model: deployment, messages, user, stream: true });
    let text = "";
    let chunks = 0;
    for await (const chunk of stream) {
      const d = chunk.choices[0]?.delta?.content;
      if (d) {
        text += d;
        chunks++;
      }
    }
    console.log(`[4] streaming OK: ${chunks} content chunks, text=${JSON.stringify(text)}`);
  } catch (e) {
    console.log(`[4] streaming FAILED: ${describe(e)}`);
  }
}

function describe(e: unknown): string {
  if (e && typeof e === "object" && "status" in e) {
    const err = e as { status?: number; message?: string };
    return `HTTP ${err.status}: ${err.message}`;
  }
  return e instanceof Error ? e.message : String(e);
}

main().catch((e) => {
  console.error(`FATAL: ${describe(e)}`);
  process.exit(1);
});
