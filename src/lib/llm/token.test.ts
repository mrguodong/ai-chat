import { describe, expect, it, vi } from "vitest";
import { createTokenProvider } from "./token";

const TOKEN_URL = "https://auth.example.test/oauth2/token";
const CLIENT_ID = "my-client-id";
const CLIENT_SECRET = "my-super-secret-value";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function setup(overrides: { skewSeconds?: number; defaultTtlSeconds?: number } = {}) {
  let nowMs = 1_000_000;
  const fetchMock = vi.fn<typeof fetch>();
  const provider = createTokenProvider({
    tokenUrl: TOKEN_URL,
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    fetch: fetchMock,
    now: () => nowMs,
    ...overrides,
  });
  return {
    provider,
    fetchMock,
    advance: (seconds: number) => {
      nowMs += seconds * 1000;
    },
  };
}

describe("createTokenProvider", () => {
  it("requests a token with client_credentials and Basic auth, and returns access_token", async () => {
    const { provider, fetchMock } = setup();
    fetchMock.mockResolvedValueOnce(jsonResponse({ access_token: "tok-1", expires_in: 3600 }));

    const token = await provider.getToken();

    expect(token).toBe("tok-1");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(TOKEN_URL);
    expect(init?.method).toBe("POST");
    expect(init?.body).toBe("grant_type=client_credentials");
    const headers = init?.headers as Record<string, string>;
    expect(headers["Content-Type"]).toBe("application/x-www-form-urlencoded");
    const expectedBasic = Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString("base64");
    expect(headers.Authorization).toBe(`Basic ${expectedBasic}`);
  });

  it("reuses the cached token while it is still valid", async () => {
    const { provider, fetchMock, advance } = setup({ skewSeconds: 60 });
    fetchMock.mockResolvedValue(jsonResponse({ access_token: "tok-1", expires_in: 3600 }));

    await provider.getToken();
    advance(3500); // 3500s < 3600s - 60s skew
    const second = await provider.getToken();

    expect(second).toBe("tok-1");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("fetches a new token once the skew window before expiry is reached (boundary)", async () => {
    const { provider, fetchMock, advance } = setup({ skewSeconds: 60 });
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ access_token: "tok-1", expires_in: 3600 }))
      .mockResolvedValueOnce(jsonResponse({ access_token: "tok-2", expires_in: 3600 }));

    await provider.getToken();
    advance(3540); // exactly expires_in - skew => considered expired
    const second = await provider.getToken();

    expect(second).toBe("tok-2");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("still serves the cached token one second before the skew window (boundary)", async () => {
    const { provider, fetchMock, advance } = setup({ skewSeconds: 60 });
    fetchMock.mockResolvedValue(jsonResponse({ access_token: "tok-1", expires_in: 3600 }));

    await provider.getToken();
    advance(3539);

    expect(await provider.getToken()).toBe("tok-1");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("shares a single in-flight request between concurrent callers", async () => {
    const { provider, fetchMock } = setup();
    fetchMock.mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 10));
      return jsonResponse({ access_token: "tok-1", expires_in: 3600 });
    });

    const tokens = await Promise.all([provider.getToken(), provider.getToken(), provider.getToken()]);

    expect(tokens).toEqual(["tok-1", "tok-1", "tok-1"]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("throws an error containing the HTTP status when the token endpoint rejects the request", async () => {
    const { provider, fetchMock } = setup();
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: "invalid_client" }, 401));

    await expect(provider.getToken()).rejects.toThrow(/401/);
  });

  it("never leaks the client secret or Basic credentials in error messages", async () => {
    const { provider, fetchMock } = setup();
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: "invalid_client" }, 401));
    const basic = Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString("base64");

    const error = await provider.getToken().then(
      () => null,
      (e: Error) => e,
    );

    expect(error).toBeInstanceOf(Error);
    expect(error!.message).not.toContain(CLIENT_SECRET);
    expect(error!.message).not.toContain(basic);
  });

  it("throws when a successful response has no access_token", async () => {
    const { provider, fetchMock } = setup();
    fetchMock.mockResolvedValueOnce(jsonResponse({ expires_in: 3600 }));

    await expect(provider.getToken()).rejects.toThrow(/access_token/);
  });

  it.each([
    ["zero", 0],
    ["negative", -10],
    ["a string", "3600"],
  ])("throws when expires_in is %s", async (_label, expiresIn) => {
    const { provider, fetchMock } = setup();
    fetchMock.mockResolvedValueOnce(jsonResponse({ access_token: "tok-1", expires_in: expiresIn }));

    await expect(provider.getToken()).rejects.toThrow(/expires_in/);
  });

  describe("when expires_in is missing from the response", () => {
    it("uses the token and keeps it cached for the default 60 seconds", async () => {
      const { provider, fetchMock, advance } = setup();
      fetchMock.mockResolvedValue(jsonResponse({ access_token: "tok-1" }));

      expect(await provider.getToken()).toBe("tok-1");
      advance(59);
      expect(await provider.getToken()).toBe("tok-1");
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("fetches a new token once the default 60 seconds have elapsed (boundary)", async () => {
      const { provider, fetchMock, advance } = setup();
      fetchMock
        .mockResolvedValueOnce(jsonResponse({ access_token: "tok-1" }))
        .mockResolvedValueOnce(jsonResponse({ access_token: "tok-2" }));

      await provider.getToken();
      advance(60);

      expect(await provider.getToken()).toBe("tok-2");
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("honours a custom defaultTtlSeconds", async () => {
      const { provider, fetchMock, advance } = setup({ defaultTtlSeconds: 300 });
      fetchMock
        .mockResolvedValueOnce(jsonResponse({ access_token: "tok-1" }))
        .mockResolvedValueOnce(jsonResponse({ access_token: "tok-2" }));

      await provider.getToken();
      advance(299);
      expect(await provider.getToken()).toBe("tok-1");
      advance(1);
      expect(await provider.getToken()).toBe("tok-2");
    });

    it("does not apply the refresh skew on top of the default TTL", async () => {
      const { provider, fetchMock, advance } = setup({ skewSeconds: 60 });
      fetchMock.mockResolvedValue(jsonResponse({ access_token: "tok-1" }));

      await provider.getToken();
      advance(30);
      await provider.getToken();

      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  it("propagates network errors", async () => {
    const { provider, fetchMock } = setup();
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"));

    await expect(provider.getToken()).rejects.toThrow("fetch failed");
  });

  it("retries on the next call after a failure instead of caching the failure", async () => {
    const { provider, fetchMock } = setup();
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ error: "server_error" }, 500))
      .mockResolvedValueOnce(jsonResponse({ access_token: "tok-ok", expires_in: 3600 }));

    await expect(provider.getToken()).rejects.toThrow(/500/);
    const token = await provider.getToken();

    expect(token).toBe("tok-ok");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
