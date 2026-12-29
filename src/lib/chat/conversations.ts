import type { HistoryRepository } from "../db/history";

export interface ConversationHandlersDeps {
  /** Resolved per request so a failure becomes a clean 500 instead of a crash at import time. */
  getHistory: () => HistoryRepository;
  /** Server-side error sink. Clients only ever see a short error code. */
  onError?: (error: unknown) => void;
}

export interface ConversationHandlers {
  list(request: Request): Promise<Response>;
  get(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response>;
}

function defaultOnError(error: unknown): void {
  const text = error instanceof Error ? `${error.name}: ${error.message}` : "unknown error";
  console.error(`[conversations] ${text}`);
}

// History changes with every chat message, so responses must never be cached.
const NO_STORE = { "Cache-Control": "no-store" };

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: NO_STORE });
}

export function createConversationHandlers({
  getHistory,
  onError = defaultOnError,
}: ConversationHandlersDeps): ConversationHandlers {
  const internalError = (error: unknown) => {
    onError(error);
    return json({ error: "internal" }, 500);
  };

  return {
    async list() {
      try {
        const conversations = await getHistory().listConversations();
        return json({
          conversations: conversations.map(({ id, title, createdAt, updatedAt }) => ({
            id,
            title,
            createdAt: createdAt.toISOString(),
            updatedAt: updatedAt.toISOString(),
          })),
        });
      } catch (error) {
        return internalError(error);
      }
    },

    async get(_request, { params }) {
      try {
        const { id } = await params;
        const conversation = await getHistory().getConversation(id);
        if (!conversation) {
          return json({ error: "conversation_not_found" }, 404);
        }
        return json({
          id: conversation.id,
          title: conversation.title,
          createdAt: conversation.createdAt.toISOString(),
          updatedAt: conversation.updatedAt.toISOString(),
          messages: conversation.messages.map(({ id: messageId, role, content, createdAt }) => ({
            id: messageId,
            role,
            content,
            createdAt: createdAt.toISOString(),
          })),
        });
      } catch (error) {
        return internalError(error);
      }
    },
  };
}
