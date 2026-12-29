import { HistoryError, type HistoryRepository } from "../db/history";
import type { ChatMessage, LlmClient } from "../llm/client";
import { deriveTitle } from "./title";

export type ChatErrorCode = "llm_failed" | "empty_response" | "internal";

export type ChatEvent =
  | { type: "conversation"; conversationId: string }
  | { type: "delta"; text: string }
  | { type: "done"; messageId: number }
  | { type: "error"; code: ChatErrorCode };

export interface StartChatInput {
  /** Continue this conversation; a new one is created when omitted. */
  conversationId?: string;
  message: string;
  /** Aborted when the client goes away. */
  signal?: AbortSignal;
}

export interface StartedChat {
  conversationId: string;
  /** Always begins with a `conversation` event; ends with `done` or `error` (or just stops if aborted). */
  events: AsyncGenerator<ChatEvent, void, undefined>;
}

export interface ChatService {
  /**
   * Validates the request and saves the user message, then returns the event stream.
   * Throws HistoryError (`invalid` | `not_found`) before anything is streamed.
   */
  startChat(input: StartChatInput): Promise<StartedChat>;
}

export interface ChatServiceDeps {
  history: HistoryRepository;
  llm: LlmClient;
  /** Server-side error sink. Clients only ever see an error code. */
  onError?: (error: unknown, context: "llm" | "save") => void;
}

function defaultOnError(error: unknown, context: "llm" | "save"): void {
  // Name and message only: never dump whole error objects (causes may carry request details).
  const text = error instanceof Error ? `${error.name}: ${error.message}` : "unknown error";
  console.error(`[chat] ${context} error: ${text}`);
}

export function createChatService({ history, llm, onError = defaultOnError }: ChatServiceDeps): ChatService {
  async function* stream(
    conversationId: string,
    llmMessages: ChatMessage[],
    signal: AbortSignal | undefined,
  ): AsyncGenerator<ChatEvent, void, undefined> {
    yield { type: "conversation", conversationId };

    let answer = "";
    try {
      for await (const piece of llm.streamChat(llmMessages, { signal })) {
        answer += piece;
        yield { type: "delta", text: piece };
      }
    } catch (error) {
      if (signal?.aborted) {
        return; // the client is gone: nothing to report, nothing to save
      }
      onError(error, "llm");
      yield { type: "error", code: "llm_failed" };
      return; // the partial answer is discarded
    }

    if (answer.trim().length === 0) {
      yield { type: "error", code: "empty_response" };
      return;
    }

    try {
      const saved = await history.addMessage(conversationId, { role: "assistant", content: answer });
      yield { type: "done", messageId: saved.id };
    } catch (error) {
      onError(error, "save");
      yield { type: "error", code: "internal" };
    }
  }

  return {
    async startChat({ conversationId, message, signal }) {
      if (typeof message !== "string" || message.trim().length === 0) {
        throw new HistoryError("invalid", "Message content must not be empty");
      }

      let id: string;
      let prior: ChatMessage[];
      if (conversationId !== undefined) {
        const existing = await history.getConversation(conversationId);
        if (!existing) {
          throw new HistoryError("not_found", "Conversation not found");
        }
        id = existing.id;
        prior = existing.messages.map(({ role, content }) => ({ role, content }));
      } else {
        // A new conversation is titled after its first message, so the history list is readable.
        id = (await history.createConversation({ title: deriveTitle(message) })).id;
        prior = [];
      }

      await history.addMessage(id, { role: "user", content: message });

      return { conversationId: id, events: stream(id, [...prior, { role: "user", content: message }], signal) };
    },
  };
}
