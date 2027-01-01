// Browser-side client for the chat and history APIs. Only types are imported from server modules.
import type { ChatErrorCode, ChatEvent } from "./service";

export type { ChatErrorCode, ChatEvent };

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface ConversationSummary {
  id: string;
  title: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StoredMessage {
  id: number;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
}

export interface ConversationDetail extends ConversationSummary {
  messages: StoredMessage[];
}

/**
 * `network`: the request could not be made. `stream_interrupted`: the response stopped before `done`/`error`.
 * `invalid_stream` / `invalid_response`: the server sent something unexpected.
 * Anything else is the `error` code from the server's JSON error body.
 */
export type ChatRequestErrorCode =
  | "network"
  | "stream_interrupted"
  | "invalid_stream"
  | "invalid_response"
  | "internal"
  | (string & {});

export class ChatRequestError extends Error {
  readonly code: ChatRequestErrorCode;
  readonly status?: number;

  constructor(code: ChatRequestErrorCode, status?: number) {
    super(code);
    this.name = "ChatRequestError";
    this.code = code;
    this.status = status;
  }
}

const defaultFetch: FetchLike = (input, init) => fetch(input, init);

function isAbort(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { name?: unknown }).name === "AbortError";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function request(fetchFn: FetchLike, url: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetchFn(url, init);
  } catch (error) {
    if (isAbort(error)) throw error;
    throw new ChatRequestError("network");
  }
}

async function failureFrom(response: Response): Promise<ChatRequestError> {
  try {
    const body: unknown = await response.json();
    if (isRecord(body) && typeof body.error === "string") {
      return new ChatRequestError(body.error, response.status);
    }
  } catch {
    // Not JSON (e.g. an HTML error page from a proxy): fall through.
  }
  return new ChatRequestError("internal", response.status);
}

function parseEvent(line: string): ChatEvent {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    throw new ChatRequestError("invalid_stream");
  }
  if (isRecord(value)) {
    switch (value.type) {
      case "conversation":
        if (typeof value.conversationId === "string") return { type: "conversation", conversationId: value.conversationId };
        break;
      case "delta":
        if (typeof value.text === "string") return { type: "delta", text: value.text };
        break;
      case "done":
        if (typeof value.messageId === "number") return { type: "done", messageId: value.messageId };
        break;
      case "error":
        if (typeof value.code === "string") return { type: "error", code: value.code as ChatErrorCode };
        break;
    }
  }
  throw new ChatRequestError("invalid_stream");
}

export interface SendMessageOptions {
  message: string;
  /** Continue this conversation; a new one is created when omitted. */
  conversationId?: string;
  signal?: AbortSignal;
  fetch?: FetchLike;
}

/**
 * Sends a message and yields the server's events as they arrive.
 * Ends normally after a `done` or `error` event. Throws ChatRequestError if the request fails or the
 * stream stops early; an abort is rethrown unchanged so callers can tell cancelling from failing.
 */
export async function* sendMessage({
  message,
  conversationId,
  signal,
  fetch: fetchFn = defaultFetch,
}: SendMessageOptions): AsyncGenerator<ChatEvent, void, undefined> {
  const body = conversationId === undefined ? { message } : { message, conversationId };
  const response = await request(fetchFn, "/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  if (!response.ok) throw await failureFrom(response);
  if (!response.body) throw new ChatRequestError("stream_interrupted");

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      let chunk: ReadableStreamReadResult<Uint8Array>;
      try {
        chunk = await reader.read();
      } catch (error) {
        if (isAbort(error)) throw error;
        throw new ChatRequestError("stream_interrupted");
      }

      if (chunk.done) {
        buffer += decoder.decode();
      } else {
        buffer += decoder.decode(chunk.value, { stream: true });
      }

      const lines = buffer.split("\n");
      // Unless the stream is over, the last piece may be an incomplete line.
      buffer = chunk.done ? "" : (lines.pop() ?? "");
      for (const line of lines) {
        if (line.trim() === "") continue;
        const event = parseEvent(line);
        yield event;
        if (event.type === "done" || event.type === "error") return;
      }

      if (chunk.done) throw new ChatRequestError("stream_interrupted");
    }
  } finally {
    // Stops the download if the consumer quit early; harmless once the stream is finished.
    reader.cancel().catch(() => {});
  }
}

async function getJson(fetchFn: FetchLike, url: string): Promise<unknown> {
  const response = await request(fetchFn, url);
  if (!response.ok) throw await failureFrom(response);
  try {
    return await response.json();
  } catch {
    throw new ChatRequestError("invalid_response");
  }
}

function isSummary(value: unknown): value is ConversationSummary {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    (value.title === null || typeof value.title === "string") &&
    typeof value.createdAt === "string" &&
    typeof value.updatedAt === "string"
  );
}

function isStoredMessage(value: unknown): value is StoredMessage {
  return (
    isRecord(value) &&
    typeof value.id === "number" &&
    (value.role === "user" || value.role === "assistant") &&
    typeof value.content === "string" &&
    typeof value.createdAt === "string"
  );
}

export async function listConversations({
  fetch: fetchFn = defaultFetch,
}: { fetch?: FetchLike } = {}): Promise<ConversationSummary[]> {
  const body = await getJson(fetchFn, "/api/conversations");
  if (!isRecord(body) || !Array.isArray(body.conversations) || !body.conversations.every(isSummary)) {
    throw new ChatRequestError("invalid_response");
  }
  return body.conversations;
}

export async function getConversation(
  id: string,
  { fetch: fetchFn = defaultFetch }: { fetch?: FetchLike } = {},
): Promise<ConversationDetail> {
  const body = await getJson(fetchFn, `/api/conversations/${encodeURIComponent(id)}`);
  if (!isSummary(body)) throw new ChatRequestError("invalid_response");
  const { messages } = body as ConversationSummary & { messages?: unknown };
  if (!Array.isArray(messages) || !messages.every(isStoredMessage)) {
    throw new ChatRequestError("invalid_response");
  }
  return { ...body, messages };
}
