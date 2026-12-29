import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { createTestDatabase, type TestDatabase } from "../../../tests/helpers/test-db";
import { createHistoryRepository, HistoryError, type HistoryRepository } from "./history";

const T0 = new Date("2026-01-01T00:00:00.000Z");

/** A controllable clock: each call returns the current time; advance() moves it. */
function makeClock() {
  let current = T0.getTime();
  return {
    now: () => new Date(current),
    advance: (ms: number) => {
      current += ms;
    },
  };
}

let db: TestDatabase;
let prisma: PrismaClient;
let clock: ReturnType<typeof makeClock>;
let repo: HistoryRepository;

beforeEach(() => {
  db = createTestDatabase();
  prisma = db.createClient();
  clock = makeClock();
  repo = createHistoryRepository(prisma, { now: clock.now });
});

afterEach(async () => {
  await db.cleanup();
});

describe("createConversation", () => {
  it("creates a conversation with a null title and the current time", async () => {
    const conversation = await repo.createConversation();

    expect(conversation.id).toEqual(expect.any(String));
    expect(conversation.id.length).toBeGreaterThan(0);
    expect(conversation.title).toBeNull();
    expect(conversation.createdAt).toEqual(T0);
    expect(conversation.updatedAt).toEqual(T0);
  });

  it("stores the given title, trimmed", async () => {
    const conversation = await repo.createConversation({ title: "  旅行の計画  " });

    expect(conversation.title).toBe("旅行の計画");
  });

  it.each([
    ["an empty string", ""],
    ["only whitespace", "   \n "],
    ["null", null],
  ])("stores a null title when the title is %s", async (_label, title) => {
    const conversation = await repo.createConversation({ title });

    expect(conversation.title).toBeNull();
  });

  it("gives every conversation a distinct id", async () => {
    const a = await repo.createConversation();
    const b = await repo.createConversation();

    expect(a.id).not.toBe(b.id);
  });
});

describe("addMessage", () => {
  it("stores the message and returns it with its role, content and conversation id", async () => {
    const conversation = await repo.createConversation();

    const message = await repo.addMessage(conversation.id, { role: "user", content: "こんにちは" });

    expect(message).toMatchObject({
      conversationId: conversation.id,
      role: "user",
      content: "こんにちは",
      createdAt: T0,
    });
    expect(message.id).toEqual(expect.any(Number));
  });

  it("keeps the content exactly as given, including newlines, unicode and surrounding spaces", async () => {
    const conversation = await repo.createConversation();
    const content = "  line1\nline2\t🙂 日本語 \n";

    await repo.addMessage(conversation.id, { role: "assistant", content });
    const loaded = await repo.getConversation(conversation.id);

    expect(loaded?.messages[0].content).toBe(content);
  });

  it("stores a very long message without truncation", async () => {
    const conversation = await repo.createConversation();
    const content = "あ".repeat(100_000);

    await repo.addMessage(conversation.id, { role: "user", content });
    const loaded = await repo.getConversation(conversation.id);

    expect(loaded?.messages[0].content).toHaveLength(100_000);
  });

  it("moves the conversation's updatedAt to the time of the new message", async () => {
    const conversation = await repo.createConversation();
    clock.advance(5_000);

    await repo.addMessage(conversation.id, { role: "user", content: "hi" });
    const loaded = await repo.getConversation(conversation.id);

    expect(loaded?.createdAt).toEqual(T0);
    expect(loaded?.updatedAt).toEqual(new Date(T0.getTime() + 5_000));
  });

  it("throws not_found for an unknown conversation and stores nothing", async () => {
    const error = await repo.addMessage("does-not-exist", { role: "user", content: "hi" }).then(
      () => null,
      (e: unknown) => e,
    );

    expect(error).toBeInstanceOf(HistoryError);
    expect((error as HistoryError).code).toBe("not_found");
    expect(await prisma.message.count()).toBe(0);
  });

  it.each([
    ["system", "system"],
    ["an empty role", ""],
    ["a different case", "User"],
  ])("throws invalid for %s as the role and stores nothing", async (_label, role) => {
    const conversation = await repo.createConversation();

    const error = await repo
      .addMessage(conversation.id, { role: role as "user", content: "hi" })
      .then(
        () => null,
        (e: unknown) => e,
      );

    expect(error).toBeInstanceOf(HistoryError);
    expect((error as HistoryError).code).toBe("invalid");
    expect(await prisma.message.count()).toBe(0);
  });

  it.each([
    ["empty", ""],
    ["only spaces", "   "],
    ["only newlines and tabs", "\n\t\n"],
  ])("throws invalid when the content is %s and stores nothing", async (_label, content) => {
    const conversation = await repo.createConversation();

    const error = await repo.addMessage(conversation.id, { role: "user", content }).then(
      () => null,
      (e: unknown) => e,
    );

    expect(error).toBeInstanceOf(HistoryError);
    expect((error as HistoryError).code).toBe("invalid");
    expect(await prisma.message.count()).toBe(0);
  });
});

describe("getConversation", () => {
  it("returns null for an unknown id", async () => {
    expect(await repo.getConversation("does-not-exist")).toBeNull();
  });

  it("returns an empty message list for a new conversation", async () => {
    const conversation = await repo.createConversation({ title: "t" });

    const loaded = await repo.getConversation(conversation.id);

    expect(loaded).toMatchObject({ id: conversation.id, title: "t", messages: [] });
  });

  it("returns the messages in the order they were added, even when they share a timestamp", async () => {
    const conversation = await repo.createConversation();
    // The clock never advances, so every message has the same createdAt.
    await repo.addMessage(conversation.id, { role: "user", content: "first" });
    await repo.addMessage(conversation.id, { role: "assistant", content: "second" });
    await repo.addMessage(conversation.id, { role: "user", content: "third" });

    const loaded = await repo.getConversation(conversation.id);

    expect(loaded?.messages.map((m) => [m.role, m.content])).toEqual([
      ["user", "first"],
      ["assistant", "second"],
      ["user", "third"],
    ]);
  });

  it("keeps insertion order even if the clock moves backwards between messages", async () => {
    const conversation = await repo.createConversation();
    clock.advance(10_000);
    await repo.addMessage(conversation.id, { role: "user", content: "added first, later timestamp" });
    clock.advance(-5_000); // e.g. a clock adjustment: the second message gets an EARLIER createdAt
    await repo.addMessage(conversation.id, { role: "assistant", content: "added second, earlier timestamp" });

    const loaded = await repo.getConversation(conversation.id);

    expect(loaded?.messages.map((m) => m.content)).toEqual([
      "added first, later timestamp",
      "added second, earlier timestamp",
    ]);
  });

  it("returns only the messages of the requested conversation", async () => {
    const a = await repo.createConversation();
    const b = await repo.createConversation();
    await repo.addMessage(a.id, { role: "user", content: "in A" });
    await repo.addMessage(b.id, { role: "user", content: "in B" });

    const loadedA = await repo.getConversation(a.id);
    const loadedB = await repo.getConversation(b.id);

    expect(loadedA?.messages.map((m) => m.content)).toEqual(["in A"]);
    expect(loadedB?.messages.map((m) => m.content)).toEqual(["in B"]);
  });
});

describe("listConversations", () => {
  it("returns an empty list when there are no conversations", async () => {
    expect(await repo.listConversations()).toEqual([]);
  });

  it("lists the most recently updated conversation first", async () => {
    const older = await repo.createConversation({ title: "older" });
    clock.advance(1_000);
    const newer = await repo.createConversation({ title: "newer" });

    const list = await repo.listConversations();

    expect(list.map((c) => c.id)).toEqual([newer.id, older.id]);
  });

  it("moves a conversation to the top when a message is added to it", async () => {
    const first = await repo.createConversation({ title: "first" });
    clock.advance(1_000);
    const second = await repo.createConversation({ title: "second" });
    clock.advance(1_000);

    await repo.addMessage(first.id, { role: "user", content: "bump" });
    const list = await repo.listConversations();

    expect(list.map((c) => c.id)).toEqual([first.id, second.id]);
  });

  it("returns summaries without loading the messages", async () => {
    const conversation = await repo.createConversation({ title: "t" });
    await repo.addMessage(conversation.id, { role: "user", content: "hi" });

    const [summary] = await repo.listConversations();

    expect(summary).toEqual({
      id: conversation.id,
      title: "t",
      createdAt: T0,
      updatedAt: T0,
    });
  });
});

describe("persistence", () => {
  it("keeps conversations and messages when the app is restarted (new client, same file)", async () => {
    const conversation = await repo.createConversation({ title: "persisted" });
    await repo.addMessage(conversation.id, { role: "user", content: "remember me" });
    await repo.addMessage(conversation.id, { role: "assistant", content: "ok" });

    const restarted = createHistoryRepository(db.createClient(), { now: clock.now });
    const loaded = await restarted.getConversation(conversation.id);

    expect(loaded?.title).toBe("persisted");
    expect(loaded?.messages.map((m) => [m.role, m.content])).toEqual([
      ["user", "remember me"],
      ["assistant", "ok"],
    ]);
    expect((await restarted.listConversations()).map((c) => c.id)).toEqual([conversation.id]);
  });
});
