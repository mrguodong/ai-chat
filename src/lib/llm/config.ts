export interface LlmConfig {
  tokenUrl: string;
  clientId: string;
  clientSecret: string;
  appKey: string;
  userId: string;
  endpoint: string;
  deployment: string;
  apiVersion: string;
}

type Env = Record<string, string | undefined>;

const DEFAULTS = {
  LLM_TOKEN_URL: "https://id.cisco.com/oauth2/default/v1/token",
  LLM_ENDPOINT: "https://chat-ai.cisco.com",
  LLM_DEPLOYMENT: "gpt-5-nano",
  LLM_API_VERSION: "2025-04-01-preview",
} as const;

function read(env: Env, name: string): string | undefined {
  const value = env[name]?.trim();
  return value ? value : undefined;
}

function required(env: Env, name: string): string {
  const value = read(env, name);
  if (value === undefined) {
    // Only the variable name is reported, never any value.
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

export function loadLlmConfig(env: Env = process.env): LlmConfig {
  return {
    tokenUrl: read(env, "LLM_TOKEN_URL") ?? DEFAULTS.LLM_TOKEN_URL,
    clientId: required(env, "CISCO_CLIENT_ID"),
    clientSecret: required(env, "CISCO_CLIENT_SECRET"),
    appKey: required(env, "CISCO_OPENAI_APP_KEY"),
    userId: required(env, "CISCO_BRAIN_USER_ID"),
    endpoint: read(env, "LLM_ENDPOINT") ?? DEFAULTS.LLM_ENDPOINT,
    deployment: read(env, "LLM_DEPLOYMENT") ?? DEFAULTS.LLM_DEPLOYMENT,
    apiVersion: read(env, "LLM_API_VERSION") ?? DEFAULTS.LLM_API_VERSION,
  };
}
