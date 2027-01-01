import { HistoryError } from "../db/history";
import type { ChatEvent, ChatService } from "./service";

export interface ChatHandlerDeps {
  /** Resolved per request so configuration problems surface as a clean 500, not a crash at import time. */
  getService: () => ChatService;
  /** Server-side error sink. Clients only ever see a short error code. */
  onError?: (error: unknown) => void;
}

function defaultOnError(error: unknown): void {
  const text = error instanceof Error ? `${error.name}: ${error.message}` : "unknown error";
  console.error(`[chat] ${text}`);
}

function jsonError(status: number, code: string): Response {
  return Response.json({ error: code }, { status });
}

interface ParsedBody {
  message: string;
  conversationId?: string;
}

function parseBody(value: unknown): ParsedBody | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  const { message, conversationId } = value as Record<string, unknown>;
  if (typeof message !== "string") {
    return null;
  }
  if (conversationId === undefined) {
    return { message };
  }
  if (typeof conversationId !== "string" || conversationId.length === 0) {
    return null;
  }
  return { message, conversationId };
}

const STREAM_HEADERS = {
  "Content-Type": "application/x-ndjson; charset=utf-8",
  "Cache-Control": "no-cache, no-transform",
  "X-Accel-Buffering": "no",
};

export function createChatHandler({ getService, onError = defaultOnError }: ChatHandlerDeps) {
  return async function POST(request: Request): Promise<Response> {
    let raw: unknown;
    try {
      raw = await request.json();
    } catch {
      return jsonError(400, "invalid_json");
    }
    const body = parseBody(raw);
    if (!body) {
      return jsonError(400, "invalid_request");
    }

    let service: ChatService;
    try {
      service = getService();
    } catch (error) {
      onError(error);
      return jsonError(500, "server_misconfigured");
    }

    let events: AsyncGenerator<ChatEvent, void, undefined>;
    try {
      ({ events } = await service.startChat({ ...body, signal: request.signal }));
    } catch (error) {
      if (error instanceof HistoryError) {
        return error.code === "not_found" ? jsonError(404, "conversation_not_found") : jsonError(400, "invalid_message");
      }
      onError(error);
      return jsonError(500, "internal");
    }

    const encoder = new TextEncoder();
    const line = (event: ChatEvent) => encoder.encode(`${JSON.stringify(event)}\n`);

    // Set when the client goes away; the stream controller must not be touched after that.
    let cancelled = false;

    const stream = new ReadableStream<Uint8Array>(
      {
        // Pull-based: the next event is produced only when the client is ready for it.
        async pull(controller) {
          try {
            const { value, done } = await events.next();
            if (cancelled) return;
            if (done) {
              controller.close();
            } else {
              controller.enqueue(line(value));
            }
          } catch (error) {
            onError(error);
            if (cancelled) return;
            controller.enqueue(line({ type: "error", code: "internal" }));
            controller.close();
          }
        },
        cancel() {
          cancelled = true;
          // Not awaited: if the LLM is mid-wait, the request signal unblocks it.
          events.return(undefined).catch(onError);
        },
      },
      { highWaterMark: 0 },
    );

    return new Response(stream, { status: 200, headers: STREAM_HEADERS });
  };
}
