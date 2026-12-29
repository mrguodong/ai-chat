import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestDatabase, type TestDatabase } from "../../../tests/helpers/test-db";
import { createHistoryRepository, type HistoryRepository } from "../db/history";
import { createConversationHandlers } from "./conversations";

const T0 = new Date("2026-03-01T09:00:00.000Z");

let db: TestDatabase;
let history: HistoryRepository;
let now: Date;

beforeEach(() => {
  db = createTestDatabase();
  now = T0;
  history = createHistoryRepository(db.createClient(), { now: () => now });
});

afterEach(async () => {
  await db.cleanup();
});

const tick = (ms: number) => {
  now = new Date(now.getTime() + ms);
};

function handlers(overrides: { history?: HistoryRepository; onError?: (e: unknown) => void } = {}) {
  const repo = overrides.history ?? history;
  return createConversationHandlers({ getHistory: () => repo, onError: overrides.onError ?? vi.fn() });
}

const request = (path: string) => new Request(`http://localhost${path}`);
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

describe("list: GET /api/conversations", () => {
  it("returns an empty list when there are no conversations", async () => {
    const response = await handlers().list(request("/api/conversations"));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ conversations: [] });
  });

  it("returns summaries, most recently updated first, with ISO dates and no messages", async () => {
    const older = await history.createConversation({ title: "older" }); // created and updated at T0
    tick(60_000);
    const newer = await history.createConversation({ title: null }); // created at T0+60s
    tick(60_000);
    await history.addMessage(newer.id, { role: "user", content: "this must not be listed" }); // updated at T0+120s

    const response = await handlers().list(request("/api/conversations"));
    const body = await response.json();

    expect(body).toEqual({
      conversations: [
        {
          id: newer.id,
          title: null,
          createdAt: new Date(T0.getTime() + 60_000).toISOString(),
          updatedAt: new Date(T0.getTime() + 120_000).toISOString(),
        },
        { id: older.id, title: "older", createdAt: T0.toISOString(), updatedAt: T0.toISOString() },
      ],
    });
    expect(JSON.stringify(body)).not.toContain("this must not be listed");
  });

  it("puts a conversation that just received a message at the top", async () => {
    const first = await history.createConversation({ title: "first" });
    tick(1_000);
    const second = await history.createConversation({ title: "second" });
    tick(1_000);
    await history.addMessage(first.id, { role: "user", content: "bump" });

    const body = await (await handlers().list(request("/api/conversations"))).json();

    expect(body.conversations.map((c: { id: string }) => c.id)).toEqual([first.id, second.id]);
  });

  it("is never cached", async () => {
    const response = await handlers().list(request("/api/conversations"));

    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("content-type")).toContain("application/json");
  });

  it("returns 500 internal without details when the repository fails", async () => {
    const failing: HistoryRepository = {
      ...history,
      listConversations: () => Promise.reject(new Error("SQLITE_CORRUPT /secret/dev.db")),
    };
    const onError = vi.fn();

    const response = await handlers({ history: failing, onError }).list(request("/api/conversations"));
    const text = await response.text();

    expect(response.status).toBe(500);
    expect(JSON.parse(text)).toEqual({ error: "internal" });
    expect(text).not.toContain("secret");
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it("returns 500 internal when the repository cannot even be created", async () => {
    const onError = vi.fn();
    const h = createConversationHandlers({
      getHistory: () => {
        throw new Error("cannot open database");
      },
      onError,
    });

    const response = await h.list(request("/api/conversations"));

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "internal" });
    expect(onError).toHaveBeenCalledTimes(1);
  });
});

describe("get: GET /api/conversations/[id]", () => {
  it("returns the conversation with its messages in order, content verbatim", async () => {
    const conversation = await history.createConversation({ title: "旅行" });
    tick(1_000);
    await history.addMessage(conversation.id, { role: "user", content: "  こんにちは\n🙂 " });
    tick(1_000);
    await history.addMessage(conversation.id, { role: "assistant", content: "はい" });

    const response = await handlers().get(request(`/api/conversations/${conversation.id}`), ctx(conversation.id));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toEqual({
      id: conversation.id,
      title: "旅行",
      createdAt: T0.toISOString(),
      updatedAt: new Date(T0.getTime() + 2_000).toISOString(),
      messages: [
        {
          id: expect.any(Number),
          role: "user",
          content: "  こんにちは\n🙂 ",
          createdAt: new Date(T0.getTime() + 1_000).toISOString(),
        },
        {
          id: expect.any(Number),
          role: "assistant",
          content: "はい",
          createdAt: new Date(T0.getTime() + 2_000).toISOString(),
        },
      ],
    });
    expect(body.messages[0].id).toBeLessThan(body.messages[1].id);
  });

  it("returns an empty message list for a conversation without messages", async () => {
    const conversation = await history.createConversation();

    const body = await (
      await handlers().get(request(`/api/conversations/${conversation.id}`), ctx(conversation.id))
    ).json();

    expect(body.messages).toEqual([]);
    expect(body.title).toBeNull();
  });

  it("returns only the requested conversation's messages", async () => {
    const a = await history.createConversation();
    const b = await history.createConversation();
    await history.addMessage(a.id, { role: "user", content: "in A" });
    await history.addMessage(b.id, { role: "user", content: "in B" });

    const body = await (await handlers().get(request(`/api/conversations/${a.id}`), ctx(a.id))).json();

    expect(body.messages.map((m: { content: string }) => m.content)).toEqual(["in A"]);
  });

  it("returns 404 conversation_not_found for an unknown id", async () => {
    const response = await handlers().get(request("/api/conversations/nope"), ctx("nope"));

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "conversation_not_found" });
  });

  it("is never cached", async () => {
    const conversation = await history.createConversation();

    const response = await handlers().get(request(`/api/conversations/${conversation.id}`), ctx(conversation.id));

    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("content-type")).toContain("application/json");
  });

  it("returns 500 internal without details when the repository fails", async () => {
    const failing: HistoryRepository = {
      ...history,
      getConversation: () => Promise.reject(new Error("disk I/O error at C:\\secret\\dev.db")),
    };
    const onError = vi.fn();

    const response = await handlers({ history: failing, onError }).get(request("/api/conversations/x"), ctx("x"));
    const text = await response.text();

    expect(response.status).toBe(500);
    expect(JSON.parse(text)).toEqual({ error: "internal" });
    expect(text).not.toContain("secret");
    expect(onError).toHaveBeenCalledTimes(1);
  });
});
