import { describe, expect, it } from "vitest";
import { loadLlmConfig } from "./config";

const REQUIRED_ENV = {
  CISCO_CLIENT_ID: "client-id-value",
  CISCO_CLIENT_SECRET: "client-secret-value",
  CISCO_OPENAI_APP_KEY: "app-key-value",
  CISCO_BRAIN_USER_ID: "user-id-value",
};

describe("loadLlmConfig", () => {
  it("maps required env vars and applies the documented defaults", () => {
    const config = loadLlmConfig({ ...REQUIRED_ENV });

    expect(config).toEqual({
      tokenUrl: "https://id.cisco.com/oauth2/default/v1/token",
      clientId: "client-id-value",
      clientSecret: "client-secret-value",
      appKey: "app-key-value",
      userId: "user-id-value",
      endpoint: "https://chat-ai.cisco.com",
      deployment: "gpt-5-nano",
      apiVersion: "2025-04-01-preview",
    });
  });

  it("lets optional env vars override the defaults", () => {
    const config = loadLlmConfig({
      ...REQUIRED_ENV,
      LLM_ENDPOINT: "https://llm.example.test",
      LLM_DEPLOYMENT: "gpt-4o-mini",
      LLM_API_VERSION: "2024-07-01-preview",
      LLM_TOKEN_URL: "https://auth.example.test/token",
    });

    expect(config.endpoint).toBe("https://llm.example.test");
    expect(config.deployment).toBe("gpt-4o-mini");
    expect(config.apiVersion).toBe("2024-07-01-preview");
    expect(config.tokenUrl).toBe("https://auth.example.test/token");
  });

  it.each(Object.keys(REQUIRED_ENV))("throws an error naming %s when it is missing", (name) => {
    const env: Record<string, string | undefined> = { ...REQUIRED_ENV };
    delete env[name];

    expect(() => loadLlmConfig(env)).toThrow(name);
  });

  it.each([
    ["an empty string", ""],
    ["only whitespace", "   "],
  ])("treats a required value that is %s as missing", (_label, value) => {
    expect(() => loadLlmConfig({ ...REQUIRED_ENV, CISCO_CLIENT_ID: value })).toThrow("CISCO_CLIENT_ID");
  });

  it("falls back to the default when an optional value is empty", () => {
    const config = loadLlmConfig({ ...REQUIRED_ENV, LLM_DEPLOYMENT: "" });

    expect(config.deployment).toBe("gpt-5-nano");
  });

  it("trims surrounding whitespace from values", () => {
    const config = loadLlmConfig({ ...REQUIRED_ENV, CISCO_OPENAI_APP_KEY: "  app-key-value \n" });

    expect(config.appKey).toBe("app-key-value");
  });

  it("does not include other secret values in the error message", () => {
    const env: Record<string, string | undefined> = { ...REQUIRED_ENV };
    delete env.CISCO_BRAIN_USER_ID;

    let message = "";
    try {
      loadLlmConfig(env);
    } catch (e) {
      message = (e as Error).message;
    }

    expect(message).toContain("CISCO_BRAIN_USER_ID");
    expect(message).not.toContain("client-secret-value");
    expect(message).not.toContain("client-id-value");
    expect(message).not.toContain("app-key-value");
  });
});
