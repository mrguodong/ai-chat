export interface TokenProviderOptions {
  tokenUrl: string;
  clientId: string;
  clientSecret: string;
  /** Refresh this many seconds before the token actually expires. Default: 60. */
  skewSeconds?: number;
  /**
   * How long to keep a token when the response has no expires_in. Used as-is
   * (no skew is subtracted). Default: 60.
   */
  defaultTtlSeconds?: number;
  /** Injectable for dependency injection; defaults to the global fetch. */
  fetch?: typeof fetch;
  /** Injectable clock in epoch milliseconds; defaults to Date.now. */
  now?: () => number;
}

export interface TokenProvider {
  getToken(): Promise<string>;
}

interface CachedToken {
  value: string;
  refreshAtMs: number;
}

const DEFAULT_SKEW_SECONDS = 60;
const DEFAULT_TTL_SECONDS = 60;

export function createTokenProvider(options: TokenProviderOptions): TokenProvider {
  const {
    tokenUrl,
    clientId,
    clientSecret,
    skewSeconds = DEFAULT_SKEW_SECONDS,
    defaultTtlSeconds = DEFAULT_TTL_SECONDS,
    fetch: fetchImpl = globalThis.fetch,
    now = Date.now,
  } = options;

  let cached: CachedToken | null = null;
  let inFlight: Promise<string> | null = null;

  async function requestToken(): Promise<string> {
    const requestedAtMs = now();
    const basic = Buffer.from(`${clientId}:${clientSecret}`).toString("base64");

    const response = await fetchImpl(tokenUrl, {
      method: "POST",
      headers: {
        Accept: "*/*",
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: `Basic ${basic}`,
      },
      body: "grant_type=client_credentials",
    });

    if (!response.ok) {
      // Only the status is reported: never echo credentials or the raw body.
      throw new Error(`Token request failed with HTTP ${response.status}`);
    }

    const body: unknown = await response.json().catch(() => null);
    const { access_token: accessToken, expires_in: expiresIn } = (body ?? {}) as Record<string, unknown>;

    if (typeof accessToken !== "string" || accessToken.length === 0) {
      throw new Error("Token response is missing access_token");
    }

    let refreshAfterSeconds: number;
    if (expiresIn === undefined) {
      refreshAfterSeconds = defaultTtlSeconds;
    } else if (typeof expiresIn === "number" && Number.isFinite(expiresIn) && expiresIn > 0) {
      refreshAfterSeconds = expiresIn - skewSeconds;
    } else {
      throw new Error("Token response has an invalid expires_in");
    }

    cached = {
      value: accessToken,
      refreshAtMs: requestedAtMs + refreshAfterSeconds * 1000,
    };
    return accessToken;
  }

  return {
    async getToken() {
      if (cached && now() < cached.refreshAtMs) {
        return cached.value;
      }
      if (!inFlight) {
        inFlight = requestToken().finally(() => {
          inFlight = null;
        });
      }
      return inFlight;
    },
  };
}
