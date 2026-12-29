import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { createTestDatabase, type TestDatabase } from "../../../tests/helpers/test-db";
import { createHistoryRepository, HistoryError, type HistoryRepository } from "../db/history";
import type { ChatMessage, LlmClient } from "../llm/client";
import { createChatService, type ChatEvent } from "./service";

// Real SQLite (real migrations) + a scripted stand-in for the external LLM.

interface LlmCall {
  messages: ChatMessage[];
  signal?: AbortSignal;
}

function makeLlm(script: (call: LlmCall) => AsyncGenerator<string, void, undefined>) {
  const calls: LlmCall[] = [];
  const llm: LlmClient = {
    streamChat(messages, options) {
      const call: LlmCall = { messages: structuredClone(messages), signal: options?.signal };
      calls.push(call);
      return script(call);
    },
  };
  return { llm, calls };
}

const answer = (...pieces: string[]) =>
  async function* () {
    for (const piece of pieces) yield piece;
  };

async function drain(events: AsyncIterable<ChatEvent>): Promise<ChatEvent[]> {
  const out: ChatEvent[] = [];
  for await (const event of events) out.push(event);
  return out;
}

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

const storedMessages = () =>
  prisma.message.findMany({ orderBy: { id: "asc" } }).then((rows) => rows.map((r) => [r.role, r.content]));

describe("startChat: new conversation", () => {
  it("creates a conversation, saves the user message, streams the answer and saves it when complete", async () => {
    const { llm } = makeLlm(answer("Hel", "lo"));
    const service = createChatService({ history, llm, onError: vi.fn() });

    const { conversationId, events } = await service.startChat({ message: "Hi there" });
    const received = await drain(events);

    expect(received[0]).toEqual({ type: "conversation", conversationId });
    expect(received.slice(1, 3)).toEqual([
      { type: "delta", text: "Hel" },
      { type: "delta", text: "lo" },
    ]);
    const done = received[3];
    expect(done.type).toBe("done");
    expect(received).toHaveLength(4);
    expect(await storedMessages()).toEqual([
      ["user", "Hi there"],
      ["assistant", "Hello"],
    ]);
    const saved = await history.getConversation(conversationId);
    expect(saved?.messages.at(-1)?.id).toBe((done as Extract<ChatEvent, { type: "done" }>).messageId);
  });

  it("saves the assistant message before it reports done", async () => {
    const { llm } = makeLlm(answer("ok"));
    const service = createChatService({ history, llm, onError: vi.fn() });
    const { events } = await service.startChat({ message: "hi" });

    for await (const event of events) {
      if (event.type === "done") {
        expect(await storedMessages()).toEqual([
          ["user", "hi"],
          ["assistant", "ok"],
        ]);
      }
    }
  });

  it("keeps the answer exactly as streamed, including whitespace, newlines and unicode", async () => {
    const { llm } = makeLlm(answer("  先頭 ", "\n", "世界🙂\n"));
    const service = createChatService({ history, llm, onError: vi.fn() });

    const { events } = await service.startChat({ message: "hi" });
    await drain(events);

    expect((await storedMessages())[1]).toEqual(["assistant", "  先頭 \n世界🙂\n"]);
  });

  it("stores the user message verbatim", async () => {
    const { llm } = makeLlm(answer("ok"));
    const service = createChatService({ history, llm, onError: vi.fn() });

    const { events } = await service.startChat({ message: "  line1\nline2  " });
    await drain(events);

    expect((await storedMessages())[0]).toEqual(["user", "  line1\nline2  "]);
  });

  it("sends only the new user message to the LLM", async () => {
    const { llm, calls } = makeLlm(answer("ok"));
    const service = createChatService({ history, llm, onError: vi.fn() });

    const { events } = await service.startChat({ message: "first question" });
    await drain(events);

    expect(calls).toHaveLength(1);
    expect(calls[0].messages).toEqual([{ role: "user", content: "first question" }]);
  });
});

describe("startChat: conversation title", () => {
  it("titles a new conversation with the beginning of the first message", async () => {
    const { llm } = makeLlm(answer("ok"));
    const service = createChatService({ history, llm, onError: vi.fn() });

    const { conversationId, events } = await service.startChat({ message: "旅行の計画を立てたい" });
    await drain(events);

    expect((await history.getConversation(conversationId))?.title).toBe("旅行の計画を立てたい");
  });

  it("shortens a long first message and flattens its newlines in the title, leaving the stored message intact", async () => {
    const { llm } = makeLlm(answer("ok"));
    const service = createChatService({ history, llm, onError: vi.fn() });
    const message = `first line\n${"x".repeat(60)}`;

    const { conversationId, events } = await service.startChat({ message });
    await drain(events);

    expect((await history.getConversation(conversationId))?.title).toBe(`first line ${"x".repeat(19)}…`);
    expect((await storedMessages())[0]).toEqual(["user", message]);
  });

  it("does not change the title of an existing conversation", async () => {
    const conversation = await history.createConversation({ title: "original title" });
    const { llm } = makeLlm(answer("ok"));
    const service = createChatService({ history, llm, onError: vi.fn() });

    const { events } = await service.startChat({ conversationId: conversation.id, message: "a different topic" });
    await drain(events);

    expect((await history.getConversation(conversation.id))?.title).toBe("original title");
  });

  it("keeps the title even when the answer fails, since the first message was stored", async () => {
    const { llm } = makeLlm(async function* () {
      throw new Error("down");
    });
    const service = createChatService({ history, llm, onError: vi.fn() });

    const { conversationId, events } = await service.startChat({ message: "still titled" });
    await drain(events);

    expect((await history.getConversation(conversationId))?.title).toBe("still titled");
  });
});

describe("startChat: existing conversation", () => {
  it("sends the whole history plus the new message to the LLM, in order, with only role and content", async () => {
    const conversation = await history.createConversation();
    await history.addMessage(conversation.id, { role: "user", content: "q1" });
    await history.addMessage(conversation.id, { role: "assistant", content: "a1" });
    const { llm, calls } = makeLlm(answer("a2"));
    const service = createChatService({ history, llm, onError: vi.fn() });

    const { conversationId, events } = await service.startChat({ conversationId: conversation.id, message: "q2" });
    const received = await drain(events);

    expect(conversationId).toBe(conversation.id);
    expect(received[0]).toEqual({ type: "conversation", conversationId: conversation.id });
    expect(calls[0].messages).toEqual([
      { role: "user", content: "q1" },
      { role: "assistant", content: "a1" },
      { role: "user", content: "q2" },
    ]);
    expect(await storedMessages()).toEqual([
      ["user", "q1"],
      ["assistant", "a1"],
      ["user", "q2"],
      ["assistant", "a2"],
    ]);
    expect(await prisma.conversation.count()).toBe(1);
  });

  it("does not leak messages of other conversations into the LLM request", async () => {
    const other = await history.createConversation();
    await history.addMessage(other.id, { role: "user", content: "secret of another chat" });
    const mine = await history.createConversation();
    const { llm, calls } = makeLlm(answer("ok"));
    const service = createChatService({ history, llm, onError: vi.fn() });

    const { events } = await service.startChat({ conversationId: mine.id, message: "hello" });
    await drain(events);

    expect(calls[0].messages).toEqual([{ role: "user", content: "hello" }]);
  });
});

describe("startChat: rejected before streaming", () => {
  it.each([
    ["empty", ""],
    ["only whitespace", "  \n\t "],
  ])("rejects a %s message with invalid, creating nothing and not calling the LLM", async (_label, message) => {
    const { llm, calls } = makeLlm(answer("x"));
    const service = createChatService({ history, llm, onError: vi.fn() });

    const error = await service.startChat({ message }).then(
      () => null,
      (e: unknown) => e,
    );

    expect(error).toBeInstanceOf(HistoryError);
    expect((error as HistoryError).code).toBe("invalid");
    expect(calls).toHaveLength(0);
    expect(await prisma.conversation.count()).toBe(0);
    expect(await prisma.message.count()).toBe(0);
  });

  it("rejects an unknown conversation id with not_found, storing nothing and not calling the LLM", async () => {
    const { llm, calls } = makeLlm(answer("x"));
    const service = createChatService({ history, llm, onError: vi.fn() });

    const error = await service.startChat({ conversationId: "missing", message: "hi" }).then(
      () => null,
      (e: unknown) => e,
    );

    expect(error).toBeInstanceOf(HistoryError);
    expect((error as HistoryError).code).toBe("not_found");
    expect(calls).toHaveLength(0);
    expect(await prisma.message.count()).toBe(0);
  });

  it("rejects a blank message for an existing conversation without touching it", async () => {
    const conversation = await history.createConversation();
    const { llm, calls } = makeLlm(answer("x"));
    const service = createChatService({ history, llm, onError: vi.fn() });

    await expect(service.startChat({ conversationId: conversation.id, message: " " })).rejects.toBeInstanceOf(
      HistoryError,
    );

    expect(calls).toHaveLength(0);
    expect(await prisma.message.count()).toBe(0);
  });
});

describe("startChat: ordering of user message and LLM call", () => {
  it("has already saved the user message when the LLM is called", async () => {
    let seenAtCall: (string | number)[][] = [];
    const { llm } = makeLlm(async function* () {
      seenAtCall = (await prisma.message.findMany()).map((r) => [r.role, r.content]);
      yield "ok";
    });
    const service = createChatService({ history, llm, onError: vi.fn() });

    const { events } = await service.startChat({ message: "persist me first" });
    await drain(events);

    expect(seenAtCall).toEqual([["user", "persist me first"]]);
  });
});

describe("failures while streaming: the partial answer is discarded", () => {
  it("reports llm_failed, keeps the user message and stores no assistant message when the stream breaks midway", async () => {
    const boom = new Error("connection reset");
    const onError = vi.fn();
    const { llm } = makeLlm(async function* () {
      yield "partial ";
      yield "answer";
      throw boom;
    });
    const service = createChatService({ history, llm, onError });

    const { events } = await service.startChat({ message: "question" });
    const received = await drain(events);

    expect(received.map((e) => e.type)).toEqual(["conversation", "delta", "delta", "error"]);
    expect(received.at(-1)).toEqual({ type: "error", code: "llm_failed" });
    expect(await storedMessages()).toEqual([["user", "question"]]);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(boom, "llm");
  });

  it("reports llm_failed when the LLM fails before sending anything", async () => {
    const { llm } = makeLlm(async function* () {
      throw new Error("Token request failed with HTTP 401");
    });
    const service = createChatService({ history, llm, onError: vi.fn() });

    const { events } = await service.startChat({ message: "question" });
    const received = await drain(events);

    expect(received).toEqual([
      { type: "conversation", conversationId: expect.any(String) },
      { type: "error", code: "llm_failed" },
    ]);
    expect(await storedMessages()).toEqual([["user", "question"]]);
  });

  it("never exposes the underlying error message to the client", async () => {
    const { llm } = makeLlm(async function* () {
      throw new Error("Bearer super-secret-token at https://internal.example");
    });
    const service = createChatService({ history, llm, onError: vi.fn() });

    const { events } = await service.startChat({ message: "question" });
    const received = await drain(events);

    expect(JSON.stringify(received)).not.toContain("super-secret-token");
    expect(JSON.stringify(received)).not.toContain("internal.example");
  });

  it.each([
    ["no pieces at all", [] as string[]],
    ["only whitespace", ["  ", "\n"]],
  ])("reports empty_response and stores no assistant message when the LLM returns %s", async (_label, pieces) => {
    const { llm } = makeLlm(answer(...pieces));
    const service = createChatService({ history, llm, onError: vi.fn() });

    const { events } = await service.startChat({ message: "question" });
    const received = await drain(events);

    expect(received.at(-1)).toEqual({ type: "error", code: "empty_response" });
    expect(received.some((e) => e.type === "done")).toBe(false);
    expect(await storedMessages()).toEqual([["user", "question"]]);
  });

  it("reports internal (not done) when saving the finished answer fails", async () => {
    const dbError = new Error("disk full");
    const onError = vi.fn();
    const failingHistory: HistoryRepository = {
      ...history,
      addMessage: (conversationId, input) =>
        input.role === "assistant" ? Promise.reject(dbError) : history.addMessage(conversationId, input),
    };
    const { llm } = makeLlm(answer("fine answer"));
    const service = createChatService({ history: failingHistory, llm, onError });

    const { events } = await service.startChat({ message: "question" });
    const received = await drain(events);

    expect(received.at(-1)).toEqual({ type: "error", code: "internal" });
    expect(received.some((e) => e.type === "done")).toBe(false);
    expect(onError).toHaveBeenCalledWith(dbError, "save");
  });
});

describe("client disconnect / cancellation", () => {
  it("passes the abort signal to the LLM", async () => {
    const controller = new AbortController();
    const { llm, calls } = makeLlm(answer("ok"));
    const service = createChatService({ history, llm, onError: vi.fn() });

    const { events } = await service.startChat({ message: "hi", signal: controller.signal });
    await drain(events);

    expect(calls[0].signal).toBe(controller.signal);
  });

  it("stops quietly and saves no assistant message when aborted mid-stream", async () => {
    const controller = new AbortController();
    const onError = vi.fn();
    const { llm } = makeLlm(async function* (call) {
      yield "first";
      // The consumer may already have aborted by the time we resume, so check before listening.
      await new Promise<void>((resolve) => {
        if (call.signal?.aborted) resolve();
        else call.signal?.addEventListener("abort", () => resolve(), { once: true });
      });
      throw new DOMException("aborted", "AbortError");
    });
    const service = createChatService({ history, llm, onError });

    const { events } = await service.startChat({ message: "hi", signal: controller.signal });
    const received: ChatEvent[] = [];
    for await (const event of events) {
      received.push(event);
      if (event.type === "delta") controller.abort();
    }

    expect(received.map((e) => e.type)).toEqual(["conversation", "delta"]);
    expect(await storedMessages()).toEqual([["user", "hi"]]);
    expect(onError).not.toHaveBeenCalled();
  });

  it("closes the LLM stream and saves nothing when the consumer stops reading early", async () => {
    let llmClosed = false;
    const { llm } = makeLlm(async function* () {
      try {
        yield "one";
        yield "two";
        yield "three";
      } finally {
        llmClosed = true;
      }
    });
    const service = createChatService({ history, llm, onError: vi.fn() });

    const { events } = await service.startChat({ message: "hi" });
    for await (const event of events) {
      if (event.type === "delta") break;
    }

    expect(llmClosed).toBe(true);
    expect(await storedMessages()).toEqual([["user", "hi"]]);
  });
});
