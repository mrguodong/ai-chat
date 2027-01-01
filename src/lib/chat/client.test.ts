import { describe, expect, it } from "vitest";
import {
  ChatRequestError,
  getConversation,
  listConversations,
  sendMessage,
  type FetchLike,
} from "./client";
import type { ChatEvent } from "./service";

const encoder = new TextEncoder();

/** A streaming response whose body is delivered in exactly the given chunks. */
function streamResponse(chunks: Uint8Array[], init: ResponseInit = {}): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
  return new Response(body, {
    status: 200,
    headers: { "Content-Type": "application/x-ndjson" },
    ...init,
  });
}

function ndjson(events: unknown[]): Uint8Array {
  return encoder.encode(events.map((event) => `${JSON.stringify(event)}\n`).join(""));
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

async function collect(events: AsyncGenerator<ChatEvent, void, undefined>): Promise<ChatEvent[]> {
  const out: ChatEvent[] = [];
  for await (const event of events) out.push(event);
  return out;
}

const happyEvents: ChatEvent[] = [
  { type: "conversation", conversationId: "c1" },
  { type: "delta", text: "こん" },
  { type: "delta", text: "にちは" },
  { type: "done", messageId: 7 },
];

describe("sendMessage: request", () => {
  it("POSTs the message and conversation id as JSON to /api/chat", async () => {
    let seen: { url: string; init: RequestInit | undefined } | undefined;
    const fetchFn: FetchLike = async (url, init) => {
      seen = { url: String(url), init };
      return streamResponse([ndjson(happyEvents)]);
    };

    await collect(sendMessage({ message: "やあ", conversationId: "c1", fetch: fetchFn }));

    expect(seen?.url).toBe("/api/chat");
    expect(seen?.init?.method).toBe("POST");
    expect(new Headers(seen?.init?.headers).get("Content-Type")).toBe("application/json");
    expect(JSON.parse(String(seen?.init?.body))).toEqual({ message: "やあ", conversationId: "c1" });
  });

  it("omits conversationId when starting a new conversation", async () => {
    let body: unknown;
    const fetchFn: FetchLike = async (_url, init) => {
      body = JSON.parse(String(init?.body));
      return streamResponse([ndjson(happyEvents)]);
    };

    await collect(sendMessage({ message: "やあ", fetch: fetchFn }));

    expect(body).toEqual({ message: "やあ" });
  });

  it("passes the abort signal to fetch", async () => {
    const controller = new AbortController();
    let signal: AbortSignal | null | undefined;
    const fetchFn: FetchLike = async (_url, init) => {
      signal = init?.signal;
      return streamResponse([ndjson(happyEvents)]);
    };

    await collect(sendMessage({ message: "x", signal: controller.signal, fetch: fetchFn }));

    expect(signal).toBe(controller.signal);
  });
});

describe("sendMessage: reading the NDJSON stream", () => {
  it("yields every event in order", async () => {
    const fetchFn: FetchLike = async () => streamResponse([ndjson(happyEvents)]);

    expect(await collect(sendMessage({ message: "x", fetch: fetchFn }))).toEqual(happyEvents);
  });

  it("reassembles a line that is split across chunks", async () => {
    const all = ndjson(happyEvents);
    const chunks = [all.slice(0, 10), all.slice(10, 55), all.slice(55)];
    const fetchFn: FetchLike = async () => streamResponse(chunks);

    expect(await collect(sendMessage({ message: "x", fetch: fetchFn }))).toEqual(happyEvents);
  });

  it("does not corrupt a multi-byte character split across chunks", async () => {
    const all = ndjson(happyEvents);
    // Cut in the middle of the 3-byte character "こ" (starts right after `"text":"`).
    const cut = all.indexOf(encoder.encode("こ")[0]) + 1;
    const fetchFn: FetchLike = async () => streamResponse([all.slice(0, cut), all.slice(cut)]);

    expect(await collect(sendMessage({ message: "x", fetch: fetchFn }))).toEqual(happyEvents);
  });

  it("handles several events in one chunk and one event per chunk alike", async () => {
    const perEvent = happyEvents.map((event) => ndjson([event]));
    const fetchFn: FetchLike = async () => streamResponse(perEvent);

    expect(await collect(sendMessage({ message: "x", fetch: fetchFn }))).toEqual(happyEvents);
  });

  it("ignores blank lines", async () => {
    const text = `\n${JSON.stringify(happyEvents[0])}\n\n${JSON.stringify(happyEvents[1])}\n\n${JSON.stringify(happyEvents[3])}\n`;
    const fetchFn: FetchLike = async () => streamResponse([encoder.encode(text)]);

    expect(await collect(sendMessage({ message: "x", fetch: fetchFn }))).toEqual([
      happyEvents[0],
      happyEvents[1],
      happyEvents[3],
    ]);
  });

  it("accepts a final event without a trailing newline", async () => {
    const text = happyEvents.map((event) => JSON.stringify(event)).join("\n");
    const fetchFn: FetchLike = async () => streamResponse([encoder.encode(text)]);

    expect(await collect(sendMessage({ message: "x", fetch: fetchFn }))).toEqual(happyEvents);
  });

  it("delivers events as they arrive, before the stream ends", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        controller.enqueue(ndjson(happyEvents.slice(0, 2)));
        await gate;
        controller.enqueue(ndjson(happyEvents.slice(2)));
        controller.close();
      },
    });
    const fetchFn: FetchLike = async () => new Response(body, { status: 200 });

    const iterator = sendMessage({ message: "x", fetch: fetchFn });
    expect((await iterator.next()).value).toEqual(happyEvents[0]);
    expect((await iterator.next()).value).toEqual(happyEvents[1]);
    release();
    expect(await collect(iterator)).toEqual(happyEvents.slice(2));
  });

  it("passes through an error event sent by the server and stops there", async () => {
    const events: ChatEvent[] = [
      { type: "conversation", conversationId: "c1" },
      { type: "delta", text: "途中" },
      { type: "error", code: "llm_failed" },
    ];
    const fetchFn: FetchLike = async () => streamResponse([ndjson(events)]);

    expect(await collect(sendMessage({ message: "x", fetch: fetchFn }))).toEqual(events);
  });
});

describe("sendMessage: failures", () => {
  it.each([
    [400, "invalid_message"],
    [400, "invalid_request"],
    [404, "conversation_not_found"],
    [500, "server_misconfigured"],
    [500, "internal"],
  ])("throws ChatRequestError with the server's code for HTTP %i %s", async (status, code) => {
    const fetchFn: FetchLike = async () => jsonResponse(status, { error: code });

    await expect(collect(sendMessage({ message: "x", fetch: fetchFn }))).rejects.toMatchObject({
      name: "ChatRequestError",
      code,
      status,
    });
  });

  it("throws code `internal` when an error response is not the expected JSON", async () => {
    const fetchFn: FetchLike = async () => new Response("<html>Bad gateway</html>", { status: 502 });

    await expect(collect(sendMessage({ message: "x", fetch: fetchFn }))).rejects.toMatchObject({
      code: "internal",
      status: 502,
    });
  });

  it("throws code `network` when fetch itself fails", async () => {
    const fetchFn: FetchLike = async () => {
      throw new TypeError("Failed to fetch");
    };

    await expect(collect(sendMessage({ message: "x", fetch: fetchFn }))).rejects.toMatchObject({
      name: "ChatRequestError",
      code: "network",
    });
  });

  it("throws code `stream_interrupted` when the stream ends without done or error", async () => {
    const fetchFn: FetchLike = async () => streamResponse([ndjson(happyEvents.slice(0, 2))]);

    const iterator = sendMessage({ message: "x", fetch: fetchFn });
    expect((await iterator.next()).value).toEqual(happyEvents[0]);
    expect((await iterator.next()).value).toEqual(happyEvents[1]);
    await expect(iterator.next()).rejects.toMatchObject({ name: "ChatRequestError", code: "stream_interrupted" });
  });

  it("throws code `stream_interrupted` when the body fails midway", async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(ndjson(happyEvents.slice(0, 2)));
        controller.error(new TypeError("network error"));
      },
    });
    const fetchFn: FetchLike = async () => new Response(body, { status: 200 });

    await expect(collect(sendMessage({ message: "x", fetch: fetchFn }))).rejects.toMatchObject({
      code: "stream_interrupted",
    });
  });

  it("throws code `invalid_stream` for a line that is not valid JSON", async () => {
    const fetchFn: FetchLike = async () => streamResponse([encoder.encode("not json\n")]);

    await expect(collect(sendMessage({ message: "x", fetch: fetchFn }))).rejects.toMatchObject({
      code: "invalid_stream",
    });
  });

  it("throws code `invalid_stream` for JSON that is not a known event", async () => {
    const fetchFn: FetchLike = async () =>
      streamResponse([ndjson([{ type: "delta" }])]); // delta without text

    await expect(collect(sendMessage({ message: "x", fetch: fetchFn }))).rejects.toMatchObject({
      code: "invalid_stream",
    });
  });

  it("rethrows an abort as-is (not as ChatRequestError) so callers can tell cancel from failure", async () => {
    const abort = new DOMException("The operation was aborted.", "AbortError");
    const fetchFn: FetchLike = async () => {
      throw abort;
    };

    await expect(collect(sendMessage({ message: "x", fetch: fetchFn }))).rejects.toBe(abort);
  });

  it("rethrows an abort that happens while reading the body", async () => {
    const abort = new DOMException("The operation was aborted.", "AbortError");
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(ndjson(happyEvents.slice(0, 1)));
        controller.error(abort);
      },
    });
    const fetchFn: FetchLike = async () => new Response(body, { status: 200 });

    await expect(collect(sendMessage({ message: "x", fetch: fetchFn }))).rejects.toBe(abort);
  });

  it("ChatRequestError is an Error with a code and optional status", () => {
    const error = new ChatRequestError("network");
    expect(error).toBeInstanceOf(Error);
    expect(error.code).toBe("network");
    expect(error.status).toBeUndefined();
  });
});

describe("listConversations", () => {
  it("GETs /api/conversations and returns the conversations", async () => {
    const conversations = [
      { id: "b", title: "二つ目", createdAt: "2026-12-30T01:00:00.000Z", updatedAt: "2026-12-30T02:00:00.000Z" },
      { id: "a", title: null, createdAt: "2026-12-29T01:00:00.000Z", updatedAt: "2026-12-29T01:00:00.000Z" },
    ];
    let url = "";
    const fetchFn: FetchLike = async (input) => {
      url = String(input);
      return jsonResponse(200, { conversations });
    };

    expect(await listConversations({ fetch: fetchFn })).toEqual(conversations);
    expect(url).toBe("/api/conversations");
  });

  it("returns an empty array when there are no conversations", async () => {
    const fetchFn: FetchLike = async () => jsonResponse(200, { conversations: [] });

    expect(await listConversations({ fetch: fetchFn })).toEqual([]);
  });

  it("throws ChatRequestError with the status on a server error", async () => {
    const fetchFn: FetchLike = async () => jsonResponse(500, { error: "internal" });

    await expect(listConversations({ fetch: fetchFn })).rejects.toMatchObject({ code: "internal", status: 500 });
  });

  it("throws code `network` when fetch fails", async () => {
    const fetchFn: FetchLike = async () => {
      throw new TypeError("Failed to fetch");
    };

    await expect(listConversations({ fetch: fetchFn })).rejects.toMatchObject({ code: "network" });
  });

  it("throws code `invalid_response` when the body has an unexpected shape", async () => {
    const fetchFn: FetchLike = async () => jsonResponse(200, { items: [] });

    await expect(listConversations({ fetch: fetchFn })).rejects.toMatchObject({ code: "invalid_response" });
  });
});

describe("getConversation", () => {
  const conversation = {
    id: "c 1/x",
    title: "題",
    createdAt: "2026-12-30T01:00:00.000Z",
    updatedAt: "2026-12-30T01:00:05.000Z",
    messages: [
      { id: 1, role: "user", content: "こんにちは", createdAt: "2026-12-30T01:00:00.000Z" },
      { id: 2, role: "assistant", content: "はい", createdAt: "2026-12-30T01:00:05.000Z" },
    ],
  };

  it("GETs the conversation by URL-encoded id and returns it", async () => {
    let url = "";
    const fetchFn: FetchLike = async (input) => {
      url = String(input);
      return jsonResponse(200, conversation);
    };

    expect(await getConversation("c 1/x", { fetch: fetchFn })).toEqual(conversation);
    expect(url).toBe("/api/conversations/c%201%2Fx");
  });

  it("throws code `conversation_not_found` with status 404 for an unknown id", async () => {
    const fetchFn: FetchLike = async () => jsonResponse(404, { error: "conversation_not_found" });

    await expect(getConversation("nope", { fetch: fetchFn })).rejects.toMatchObject({
      code: "conversation_not_found",
      status: 404,
    });
  });

  it("throws code `invalid_response` when messages are missing", async () => {
    const fetchFn: FetchLike = async () => jsonResponse(200, { id: "c", title: null });

    await expect(getConversation("c", { fetch: fetchFn })).rejects.toMatchObject({ code: "invalid_response" });
  });

  it("throws code `invalid_response` when a message has an unknown role", async () => {
    const bad = { ...conversation, messages: [{ ...conversation.messages[0], role: "system" }] };
    const fetchFn: FetchLike = async () => jsonResponse(200, bad);

    await expect(getConversation("c", { fetch: fetchFn })).rejects.toMatchObject({ code: "invalid_response" });
  });
});
