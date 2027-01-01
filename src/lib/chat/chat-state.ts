// Pure state transitions for the chat screen (no React, no I/O), so they can be unit-tested.
import type { ChatEvent, StoredMessage } from "./client";

export interface ChatMessage {
  /** Stable React key, unique within the state. */
  key: string;
  role: "user" | "assistant";
  content: string;
}

export interface ChatError {
  code: string;
  /** The question whose answer failed; sending it again retries. */
  retryText: string;
}

export interface ChatState {
  conversationId: string | null;
  messages: ChatMessage[];
  status: "idle" | "streaming";
  error: ChatError | null;
  nextKey: number;
}

export type ChatAction =
  | { type: "select"; conversationId: string; messages: StoredMessage[] }
  | { type: "new" }
  | { type: "submit"; text: string }
  | { type: "event"; event: ChatEvent }
  | { type: "failure"; code: string }
  | { type: "cancel" };

export const initialChatState: ChatState = {
  conversationId: null,
  messages: [],
  status: "idle",
  error: null,
  nextKey: 0,
};

/** Drops the unfinished assistant message: a partial answer is never kept (it is not saved on the server either). */
function withoutPartialAnswer(messages: ChatMessage[]): ChatMessage[] {
  const last = messages.at(-1);
  return last?.role === "assistant" ? messages.slice(0, -1) : messages;
}

function fail(state: ChatState, code: string): ChatState {
  const messages = withoutPartialAnswer(state.messages);
  const question = messages.at(-1);
  return {
    ...state,
    messages,
    status: "idle",
    error: question?.role === "user" ? { code, retryText: question.content } : null,
  };
}

export function chatReducer(state: ChatState, action: ChatAction): ChatState {
  switch (action.type) {
    case "select": {
      if (state.status === "streaming") return state;
      return {
        conversationId: action.conversationId,
        messages: action.messages.map((message, index) => ({
          key: `m${index}`,
          role: message.role,
          content: message.content,
        })),
        status: "idle",
        error: null,
        nextKey: action.messages.length,
      };
    }
    case "new":
      return state.status === "streaming" ? state : initialChatState;
    case "submit": {
      if (state.status === "streaming" || action.text.trim() === "") return state;
      return {
        ...state,
        messages: [
          ...state.messages,
          { key: `m${state.nextKey}`, role: "user", content: action.text },
          { key: `m${state.nextKey + 1}`, role: "assistant", content: "" },
        ],
        status: "streaming",
        error: null,
        nextKey: state.nextKey + 2,
      };
    }
    case "event": {
      if (state.status !== "streaming") return state;
      const { event } = action;
      switch (event.type) {
        case "conversation":
          return { ...state, conversationId: event.conversationId };
        case "delta": {
          const last = state.messages.at(-1);
          if (last?.role !== "assistant") return state;
          return {
            ...state,
            messages: [...state.messages.slice(0, -1), { ...last, content: last.content + event.text }],
          };
        }
        case "done":
          return { ...state, status: "idle" };
        case "error":
          return fail(state, event.code);
      }
    }
    case "failure":
      return state.status === "streaming" ? fail(state, action.code) : state;
    case "cancel":
      return state.status === "streaming"
        ? { ...state, messages: withoutPartialAnswer(state.messages), status: "idle", error: null }
        : state;
  }
}

const MESSAGES: Record<string, string> = {
  llm_failed: "AIからの応答を取得できませんでした。もう一度お試しください。",
  empty_response: "AIから空の応答が返りました。もう一度お試しください。",
  network: "サーバーに接続できませんでした。接続を確認してもう一度お試しください。",
  stream_interrupted: "応答が途中で途切れました。もう一度お試しください。",
  conversation_not_found: "この会話が見つかりません。新しい会話を始めてください。",
};

const GENERIC_MESSAGE = "エラーが発生しました。しばらくしてからもう一度お試しください。";

/** Japanese text for an error code. Unknown or internal codes get a generic message; the code itself is not shown. */
export function errorMessage(code: string): string {
  return Object.hasOwn(MESSAGES, code) ? MESSAGES[code] : GENERIC_MESSAGE;
}
