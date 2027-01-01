import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { createTestDatabase, type TestDatabase } from "../../../tests/helpers/test-db";
import { createHistoryRepository, type HistoryRepository } from "../db/history";
import type { LlmClient } from "../llm/client";
import { createChatHandler } from "./handler";
import { createChatService, type ChatService } from "./service";

let db: TestDatabase;
let prisma: PrismaClient;
let history: HistoryRepository;

beforeEach(() => {
  db = createTestDatabase();
  prisma = db.createClient();
  history = createHistoryRepository(prisma);
});

afterEach(async () => {
  await db.cleanup();
});

function llmReturning(...pieces: string[]): LlmClient {
  return {
    async *streamChat() {
      for (const piece of pieces) yield piece;
    },
  };
}

function handlerFor(llm: LlmClient) {
  const service = createChatService({ history, llm, onError: vi.fn() });
  return createChatHandler({ getService: () => service, onError: vi.fn() });
}

function post(body: unknown, init: { raw?: boolean; signal?: AbortSignal } = {}): Request {
  return new Request("http://localhost/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: init.raw ? (body as string) : JSON.stringify(body),
    signal: init.signal,
  });
}

async function readEvents(response: Response): Promise<Record<string, unknown>[]> {
  const text = await response.text();
  expect(text.endsWith("\n") || text === "").toBe(true);
  return text
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

const storedMessages = () =>
  prisma.message.findMany({ orderBy: { id: "asc" } }).then((rows) => rows.map((r) => [r.role, r.content]));

describe("POST handler: success", () => {
  it("streams newline-delimited JSON events with the right headers", async () => {
    const handler = handlerFor(llmReturning("こん", "にちは"));

    const response = await handler(post({ message: "hello" }));
    const events = await readEvents(response);

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/x-ndjson");
    expect(response.headers.get("cache-control")).toContain("no-cache");
    expect(events.map((e) => e.type)).toEqual(["conversation", "delta", "delta", "done"]);
    expect(events[1]).toEqual({ type: "delta", text: "こん" });
    expect(events[2]).toEqual({ type: "delta", text: "にちは" });
    expect(await storedMessages()).toEqual([
      ["user", "hello"],
      ["assistant", "こんにちは"],
    ]);
  });

  it("continues an existing conversation when conversationId is given", async () => {
    const conversation = await history.createConversation();
    await history.addMessage(conversation.id, { role: "user", content: "q1" });
    await history.addMessage(conversation.id, { role: "assistant", content: "a1" });
    const handler = handlerFor(llmReturning("a2"));

    const response = await handler(post({ conversationId: conversation.id, message: "q2" }));
    const events = await readEvents(response);

    expect(events[0]).toEqual({ type: "conversation", conversationId: conversation.id });
    expect(await storedMessages()).toEqual([
      ["user", "q1"],
      ["assistant", "a1"],
      ["user", "q2"],
      ["assistant", "a2"],
    ]);
  });

  it("really streams: the first events arrive before the LLM has finished", async () => {
    let openGate!: () => void;
    const gate = new Promise<void>((resolve) => (openGate = resolve));
    const llm: LlmClient = {
      async *streamChat() {
        yield "early";
        await gate; // the answer is not finished until the test says so
        yield "late";
      },
    };
    const handler = handlerFor(llm);

    const response = await handler(post({ message: "hi" }));
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let received = "";
    while (!received.includes('"early"')) {
      const { value, done } = await reader.read();
      expect(done).toBe(false);
      received += decoder.decode(value, { stream: true });
    }

    expect(received).toContain('"type":"conversation"');
    expect(received).not.toContain('"late"');
    expect(await storedMessages()).toEqual([["user", "hi"]]); // nothing saved while streaming

    openGate();
    let rest = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      rest += decoder.decode(value, { stream: true });
    }
    expect(rest).toContain('"late"');
    expect(rest).toContain('"type":"done"');
  });
});

describe("POST handler: bad requests", () => {
  it("returns 400 invalid_json for a body that is not JSON, storing nothing", async () => {
    const handler = handlerFor(llmReturning("x"));

    const response = await handler(post("{not json", { raw: true }));

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_json" });
    expect(await prisma.message.count()).toBe(0);
  });

  it.each([
    ["a JSON array", []],
    ["null", null],
    ["a number", 42],
    ["an object without message", { conversationId: "abc" }],
    ["a non-string message", { message: 123 }],
    ["a non-string conversationId", { message: "hi", conversationId: 5 }],
    ["an empty conversationId", { message: "hi", conversationId: "" }],
  ])("returns 400 invalid_request for %s", async (_label, body) => {
    const handler = handlerFor(llmReturning("x"));

    const response = await handler(post(body));

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_request" });
    expect(await prisma.message.count()).toBe(0);
    expect(await prisma.conversation.count()).toBe(0);
  });

  it.each([
    ["empty", ""],
    ["only whitespace", "  \n "],
  ])("returns 400 invalid_message for a %s message", async (_label, message) => {
    const handler = handlerFor(llmReturning("x"));

    const response = await handler(post({ message }));

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_message" });
    expect(await prisma.conversation.count()).toBe(0);
  });

  it("returns 404 conversation_not_found for an unknown conversationId", async () => {
    const handler = handlerFor(llmReturning("x"));

    const response = await handler(post({ conversationId: "missing", message: "hi" }));

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "conversation_not_found" });
    expect(await prisma.message.count()).toBe(0);
  });
});

describe("POST handler: server-side failures", () => {
  it("returns 500 server_misconfigured without leaking the reason when the service cannot be created", async () => {
    const onError = vi.fn();
    const handler = createChatHandler({
      getService: () => {
        throw new Error("Missing required environment variable: CISCO_CLIENT_SECRET");
      },
      onError,
    });

    const response = await handler(post({ message: "hi" }));
    const text = await response.text();

    expect(response.status).toBe(500);
    expect(JSON.parse(text)).toEqual({ error: "server_misconfigured" });
    expect(text).not.toContain("CISCO_CLIENT_SECRET");
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it("returns 500 internal without leaking details when startChat fails unexpectedly", async () => {
    const failing: ChatService = {
      startChat: () => Promise.reject(new Error("SQLITE_CORRUPT: /secret/path/dev.db")),
    };
    const onError = vi.fn();
    const handler = createChatHandler({ getService: () => failing, onError });

    const response = await handler(post({ message: "hi" }));
    const text = await response.text();

    expect(response.status).toBe(500);
    expect(JSON.parse(text)).toEqual({ error: "internal" });
    expect(text).not.toContain("secret/path");
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it("ends the stream with an internal error event, without details, when the event source throws unexpectedly", async () => {
    const boom = new Error("kaboom at /secret/path");
    const faulty: ChatService = {
      startChat: async () => ({
        conversationId: "c1",
        events: (async function* () {
          yield { type: "conversation", conversationId: "c1" } as const;
          throw boom;
        })(),
      }),
    };
    const onError = vi.fn();
    const handler = createChatHandler({ getService: () => faulty, onError });

    const response = await handler(post({ message: "hi" }));
    const text = await response.text();
    const events = text
      .split("\n")
      .filter((l) => l.length > 0)
      .map((l) => JSON.parse(l) as unknown);

    expect(response.status).toBe(200);
    expect(events).toEqual([
      { type: "conversation", conversationId: "c1" },
      { type: "error", code: "internal" },
    ]);
    expect(text).not.toContain("kaboom");
    expect(onError).toHaveBeenCalledWith(boom);
  });

  it("keeps HTTP 200 and ends the stream with an error event when the LLM fails midway; the partial answer is not saved", async () => {
    const llm: LlmClient = {
      async *streamChat() {
        yield "partial";
        throw new Error("upstream 500");
      },
    };
    const handler = handlerFor(llm);

    const response = await handler(post({ message: "question" }));
    const events = await readEvents(response);

    expect(response.status).toBe(200);
    expect(events.map((e) => e.type)).toEqual(["conversation", "delta", "error"]);
    expect(events.at(-1)).toEqual({ type: "error", code: "llm_failed" });
    expect(await storedMessages()).toEqual([["user", "question"]]);
  });
});

describe("POST handler: client goes away", () => {
  /** A service whose event source waits at a gate after its first event, then runs `finish`. */
  function gatedService(finish: () => void) {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const service: ChatService = {
      startChat: async () => ({
        conversationId: "c1",
        events: (async function* () {
          yield { type: "conversation", conversationId: "c1" } as const;
          await gate;
          finish();
        })(),
      }),
    };
    return { service, release };
  }

  it("does not report an error when the event source finishes after the client cancelled a pending read", async () => {
    const { service, release } = gatedService(() => {});
    const onError = vi.fn();
    const handler = createChatHandler({ getService: () => service, onError });

    const response = await handler(post({ message: "hi" }));
    const reader = response.body!.getReader();
    await reader.read(); // the conversation event
    const pending = reader.read();
    await new Promise((resolve) => setTimeout(resolve, 10)); // let the server start waiting for the next event
    await reader.cancel();
    await pending;
    release();
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(onError).not.toHaveBeenCalled();
  });

  it("reports only the real error, not a closed-stream error, when the event source fails after the client cancelled", async () => {
    const boom = new Error("real failure");
    const { service, release } = gatedService(() => {
      throw boom;
    });
    const onError = vi.fn();
    const handler = createChatHandler({ getService: () => service, onError });

    const response = await handler(post({ message: "hi" }));
    const reader = response.body!.getReader();
    await reader.read();
    const pending = reader.read();
    await new Promise((resolve) => setTimeout(resolve, 10)); // let the server start waiting for the next event
    await reader.cancel();
    await pending;
    release();
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(boom);
  });

  it("stops the LLM stream and saves no answer when the client cancels the response body", async () => {
    let llmClosed = false;
    const llm: LlmClient = {
      async *streamChat() {
        try {
          yield "one";
          await new Promise<void>(() => {}); // never finishes by itself
        } finally {
          llmClosed = true;
        }
      },
    };
    const handler = handlerFor(llm);

    const response = await handler(post({ message: "hi" }));
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let received = "";
    while (!received.includes('"one"')) {
      const { value } = await reader.read();
      received += decoder.decode(value, { stream: true });
    }
    await reader.cancel();

    await vi.waitFor(() => expect(llmClosed).toBe(true));
    expect(await storedMessages()).toEqual([["user", "hi"]]);
  });

  it("passes the request's abort signal down so an aborted request saves no answer", async () => {
    const controller = new AbortController();
    const llm: LlmClient = {
      async *streamChat(_messages, options) {
        yield "first";
        await new Promise<void>((resolve) => {
          if (options?.signal?.aborted) resolve();
          else options?.signal?.addEventListener("abort", () => resolve(), { once: true });
        });
        throw new DOMException("aborted", "AbortError");
      },
    };
    const handler = handlerFor(llm);

    const response = await handler(post({ message: "hi" }, { signal: controller.signal }));
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let received = "";
    while (!received.includes('"first"')) {
      const { value } = await reader.read();
      received += decoder.decode(value, { stream: true });
    }
    controller.abort();
    for (;;) {
      const { done } = await reader.read().catch(() => ({ done: true }));
      if (done) break;
    }

    expect(await storedMessages()).toEqual([["user", "hi"]]);
  });
});
