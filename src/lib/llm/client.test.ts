import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createLlmClient, LlmError, type ChatMessage } from "./client";

// These tests run the real `openai` SDK against a local HTTP server that speaks
// the Server-Sent-Events format of the chat completions API. Only the network
// peer is fake; request building and stream parsing are the real thing.

interface CapturedRequest {
  method?: string;
  path: string;
  query: URLSearchParams;
  headers: http.IncomingHttpHeaders;
  body: Record<string, unknown>;
}

type Handler = (res: http.ServerResponse, req: CapturedRequest) => void | Promise<void>;

const servers: http.Server[] = [];

async function startServer(handler: Handler) {
  const requests: CapturedRequest[] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const url = new URL(req.url ?? "/", "http://localhost");
      const captured: CapturedRequest = {
        method: req.method,
        path: url.pathname,
        query: url.searchParams,
        headers: req.headers,
        body: JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"),
      };
      requests.push(captured);
      void handler(res, captured);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  servers.push(server);
  const { port } = server.address() as AddressInfo;
  return { endpoint: `http://127.0.0.1:${port}`, requests, server };
}

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (s) =>
        new Promise<void>((resolve) => {
          s.closeAllConnections();
          s.close(() => resolve());
        }),
    ),
  );
});

function sseHeaders(res: http.ServerResponse) {
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
}

function sseChunk(delta: Record<string, unknown>, finishReason: string | null = null): string {
  const payload = {
    id: "chatcmpl-test",
    object: "chat.completion.chunk",
    created: 0,
    model: "test-model",
    choices: [{ index: 0, delta, finish_reason: finishReason }],
  };
  return `data: ${JSON.stringify(payload)}\n\n`;
}

/** A complete, well-formed streamed answer. */
function completeStream(res: http.ServerResponse, pieces: string[]) {
  sseHeaders(res);
  res.write(sseChunk({ role: "assistant", content: "" }));
  for (const p of pieces) res.write(sseChunk({ content: p }));
  res.write(sseChunk({}, "stop"));
  res.write("data: [DONE]\n\n");
  res.end();
}

const CONFIG = {
  deployment: "test-deployment",
  apiVersion: "2025-04-01-preview",
  appKey: "test-app-key",
  userId: "test-user",
};

const MESSAGES: ChatMessage[] = [
  { role: "system", content: "You are helpful." },
  { role: "user", content: "Hello" },
];

async function collect(iter: AsyncIterable<string>): Promise<string[]> {
  const out: string[] = [];
  for await (const piece of iter) out.push(piece);
  return out;
}

describe("createLlmClient.streamChat", () => {
  it("calls the Azure-style chat completions endpoint with the expected request", async () => {
    const { endpoint, requests } = await startServer((res) => completeStream(res, ["Hi"]));
    const client = createLlmClient({ ...CONFIG, endpoint }, async () => "token-abc");

    await collect(client.streamChat(MESSAGES));

    expect(requests).toHaveLength(1);
    const req = requests[0];
    expect(req.method).toBe("POST");
    expect(req.path).toBe("/openai/deployments/test-deployment/chat/completions");
    expect(req.query.get("api-version")).toBe("2025-04-01-preview");
    expect(req.headers["api-key"]).toBe("token-abc");
    expect(req.body.stream).toBe(true);
    expect(req.body.messages).toEqual(MESSAGES);
    expect(JSON.parse(req.body.user as string)).toEqual({ appkey: "test-app-key", user: "test-user" });
  });

  it("yields the text pieces in order and skips chunks without content", async () => {
    const { endpoint } = await startServer((res) => completeStream(res, ["Hel", "lo ", "world"]));
    const client = createLlmClient({ ...CONFIG, endpoint }, async () => "t");

    const pieces = await collect(client.streamChat(MESSAGES));

    expect(pieces).toEqual(["Hel", "lo ", "world"]);
  });

  it("does not send a temperature unless one is configured", async () => {
    const { endpoint, requests } = await startServer((res) => completeStream(res, ["x"]));
    const client = createLlmClient({ ...CONFIG, endpoint }, async () => "t");

    await collect(client.streamChat(MESSAGES));

    expect(requests[0].body).not.toHaveProperty("temperature");
  });

  it("sends the configured temperature, including 0", async () => {
    const { endpoint, requests } = await startServer((res) => completeStream(res, ["x"]));
    const client = createLlmClient({ ...CONFIG, endpoint, temperature: 0 }, async () => "t");

    await collect(client.streamChat(MESSAGES));

    expect(requests[0].body.temperature).toBe(0);
  });

  it("asks for a token on every call so refreshed tokens are picked up", async () => {
    const { endpoint, requests } = await startServer((res) => completeStream(res, ["x"]));
    const getToken = vi.fn().mockResolvedValueOnce("token-1").mockResolvedValueOnce("token-2");
    const client = createLlmClient({ ...CONFIG, endpoint }, getToken);

    await collect(client.streamChat(MESSAGES));
    await collect(client.streamChat(MESSAGES));

    expect(getToken).toHaveBeenCalledTimes(2);
    expect(requests.map((r) => r.headers["api-key"])).toEqual(["token-1", "token-2"]);
  });

  it("rejects an empty message list without calling the server", async () => {
    const { endpoint, requests } = await startServer((res) => completeStream(res, ["x"]));
    const client = createLlmClient({ ...CONFIG, endpoint }, async () => "t");

    await expect(collect(client.streamChat([]))).rejects.toThrow(LlmError);
    expect(requests).toHaveLength(0);
  });

  it("propagates a token acquisition failure and sends no request", async () => {
    const { endpoint, requests } = await startServer((res) => completeStream(res, ["x"]));
    const client = createLlmClient({ ...CONFIG, endpoint }, async () => {
      throw new Error("Token request failed with HTTP 401");
    });

    await expect(collect(client.streamChat(MESSAGES))).rejects.toThrow("Token request failed with HTTP 401");
    expect(requests).toHaveLength(0);
  });

  it.each([401, 429, 500])("throws an LlmError carrying status %i and does not retry", async (status) => {
    const { endpoint, requests } = await startServer((res) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: "nope" } }));
    });
    const client = createLlmClient({ ...CONFIG, endpoint }, async () => "secret-token-value");

    const error = await collect(client.streamChat(MESSAGES)).then(
      () => null,
      (e: unknown) => e,
    );

    expect(error).toBeInstanceOf(LlmError);
    expect((error as LlmError).status).toBe(status);
    expect((error as LlmError).message).toContain(String(status));
    expect((error as LlmError).message).not.toContain("secret-token-value");
    expect(requests).toHaveLength(1);
  });

  it("yields the pieces received so far and then throws when the stream ends without a finish_reason", async () => {
    const { endpoint } = await startServer((res) => {
      sseHeaders(res);
      res.write(sseChunk({ role: "assistant", content: "" }));
      res.write(sseChunk({ content: "partial " }));
      res.write(sseChunk({ content: "answer" }));
      res.end(); // no finish_reason, no [DONE]
    });
    const client = createLlmClient({ ...CONFIG, endpoint }, async () => "t");
    const received: string[] = [];

    const run = async () => {
      for await (const piece of client.streamChat(MESSAGES)) received.push(piece);
    };

    await expect(run()).rejects.toThrow(LlmError);
    expect(received).toEqual(["partial ", "answer"]);
  });

  it("throws when the connection is dropped in the middle of the stream", async () => {
    const { endpoint } = await startServer((res) => {
      sseHeaders(res);
      res.write(sseChunk({ content: "partial" }));
      setTimeout(() => res.destroy(), 20);
    });
    const client = createLlmClient({ ...CONFIG, endpoint }, async () => "t");
    const received: string[] = [];

    const run = async () => {
      for await (const piece of client.streamChat(MESSAGES)) received.push(piece);
    };

    await expect(run()).rejects.toThrow();
    expect(received).toEqual(["partial"]);
  });

  it("stops and closes the connection when the caller aborts", async () => {
    let closed!: () => void;
    const connectionClosed = new Promise<void>((resolve) => (closed = resolve));
    const { endpoint } = await startServer((res) => {
      sseHeaders(res);
      res.write(sseChunk({ content: "first" }));
      res.on("close", closed); // keep the stream open until the client goes away
    });
    const client = createLlmClient({ ...CONFIG, endpoint }, async () => "t");
    const controller = new AbortController();
    const received: string[] = [];

    const run = async () => {
      for await (const piece of client.streamChat(MESSAGES, { signal: controller.signal })) {
        received.push(piece);
        controller.abort();
      }
    };

    await expect(run()).rejects.toThrow();
    await connectionClosed;
    expect(received).toEqual(["first"]);
  });
});
