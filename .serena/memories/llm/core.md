# src/lib/llm

Files: `config.ts` (env -> config), `token.ts` (OAuth token provider), `client.ts` (streaming chat). Each has a colocated test.

## Non-obvious behavior
- Auth is two-step: client-credentials token (cached) is passed to `AzureOpenAI` as `apiKey` (sent as the `api-key` header, verified against the real gateway). The SDK client is rebuilt on every `streamChat` call so a refreshed token is always used.
- `streamChat` sets `maxRetries: 0` on purpose: replaying a partly streamed answer would duplicate text.
- A stream is complete only if some chunk carried a `finish_reason`; ending without one (clean close or drop) throws `LlmError`. Callers must treat any thrown error as "discard the partial answer".
- Token cache: refresh at `expires_in - skewSeconds` (default 60). If `expires_in` is missing, keep 60s (`defaultTtlSeconds`) with NO skew subtracted. 0 / negative / non-number `expires_in` throws. Concurrent callers share one in-flight request; failures are not cached.
- The `user` request field is a JSON string `{"appkey","user"}` built from env, required by the internal gateway.
- `temperature` is omitted unless configured (the gateway accepts both; model default is used).
- Required env: `CISCO_CLIENT_ID`, `CISCO_CLIENT_SECRET`, `CISCO_OPENAI_APP_KEY`, `CISCO_BRAIN_USER_ID`; optional `LLM_ENDPOINT`, `LLM_DEPLOYMENT`, `LLM_API_VERSION`, `LLM_TOKEN_URL` (defaults in `config.ts`).
