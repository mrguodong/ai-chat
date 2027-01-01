import { describe, expect, it } from "vitest";
import { chatReducer, errorMessage, initialChatState, type ChatState } from "./chat-state";
import type { StoredMessage } from "./client";

function submitted(text = "こんにちは"): ChatState {
  return chatReducer(initialChatState, { type: "submit", text });
}

const stored: StoredMessage[] = [
  { id: 1, role: "user", content: "1+1は?", createdAt: "2026-12-30T01:00:00.000Z" },
  { id: 2, role: "assistant", content: "2です。", createdAt: "2026-12-30T01:00:05.000Z" },
];

describe("initial state", () => {
  it("is an empty idle chat without a conversation or error", () => {
    expect(initialChatState).toMatchObject({ conversationId: null, messages: [], status: "idle", error: null });
  });
});

describe("submit", () => {
  it("adds the user message and an empty assistant message and starts streaming", () => {
    const state = submitted("こんにちは");

    expect(state.status).toBe("streaming");
    expect(state.messages.map(({ role, content }) => ({ role, content }))).toEqual([
      { role: "user", content: "こんにちは" },
      { role: "assistant", content: "" },
    ]);
  });

  it("keeps earlier messages and the conversation id", () => {
    const loaded = chatReducer(initialChatState, { type: "select", conversationId: "c1", messages: stored });

    const state = chatReducer(loaded, { type: "submit", text: "続きを" });

    expect(state.conversationId).toBe("c1");
    expect(state.messages.map((m) => m.content)).toEqual(["1+1は?", "2です。", "続きを", ""]);
  });

  it("clears a previous error", () => {
    const failed = chatReducer(submitted("a"), { type: "failure", code: "network" });
    expect(failed.error).not.toBeNull();

    expect(chatReducer(failed, { type: "submit", text: "a" }).error).toBeNull();
  });

  it("gives every message a distinct key", () => {
    let state = submitted("one");
    state = chatReducer(state, { type: "event", event: { type: "done", messageId: 1 } });
    state = chatReducer(state, { type: "submit", text: "two" });

    const keys = state.messages.map((m) => m.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("ignores a submit while a response is streaming", () => {
    const streaming = submitted("first");

    expect(chatReducer(streaming, { type: "submit", text: "second" })).toBe(streaming);
  });

  it.each(["", "   ", "\n\t "])("ignores a blank message %j", (text) => {
    expect(chatReducer(initialChatState, { type: "submit", text })).toBe(initialChatState);
  });
});

describe("events", () => {
  it("stores the conversation id announced by the server", () => {
    const state = chatReducer(submitted(), {
      type: "event",
      event: { type: "conversation", conversationId: "new-1" },
    });

    expect(state.conversationId).toBe("new-1");
  });

  it("appends deltas to the assistant message in order", () => {
    let state = submitted();
    for (const text of ["こん", "にちは", "!"]) {
      state = chatReducer(state, { type: "event", event: { type: "delta", text } });
    }

    expect(state.messages.at(-1)).toMatchObject({ role: "assistant", content: "こんにちは!" });
    expect(state.messages[0]).toMatchObject({ role: "user", content: "こんにちは" });
    expect(state.status).toBe("streaming");
  });

  it("finishes on done: back to idle, answer kept", () => {
    let state = chatReducer(submitted(), { type: "event", event: { type: "delta", text: "答え" } });
    state = chatReducer(state, { type: "event", event: { type: "done", messageId: 9 } });

    expect(state.status).toBe("idle");
    expect(state.error).toBeNull();
    expect(state.messages.at(-1)?.content).toBe("答え");
  });

  it("on an error event discards the partial answer and records the error with the unsent text", () => {
    let state = chatReducer(submitted("質問です"), { type: "event", event: { type: "delta", text: "途中まで" } });
    state = chatReducer(state, { type: "event", event: { type: "error", code: "llm_failed" } });

    expect(state.status).toBe("idle");
    expect(state.messages.map(({ role, content }) => ({ role, content }))).toEqual([
      { role: "user", content: "質問です" },
    ]);
    expect(state.error).toEqual({ code: "llm_failed", retryText: "質問です" });
  });

  it("ignores events when nothing is streaming", () => {
    const loaded = chatReducer(initialChatState, { type: "select", conversationId: "c1", messages: stored });

    expect(chatReducer(loaded, { type: "event", event: { type: "delta", text: "遅れて届いた" } })).toBe(loaded);
  });
});

describe("failure (request failed or stream broke)", () => {
  it("discards the partial answer, keeps the question, and offers a resend", () => {
    let state = chatReducer(submitted("質問"), { type: "event", event: { type: "delta", text: "途中" } });
    state = chatReducer(state, { type: "failure", code: "stream_interrupted" });

    expect(state.status).toBe("idle");
    expect(state.messages.map((m) => m.content)).toEqual(["質問"]);
    expect(state.error).toEqual({ code: "stream_interrupted", retryText: "質問" });
  });

  it("keeps the conversation id announced before the failure", () => {
    let state = chatReducer(submitted(), { type: "event", event: { type: "conversation", conversationId: "c9" } });
    state = chatReducer(state, { type: "failure", code: "network" });

    expect(state.conversationId).toBe("c9");
  });

  it("does nothing when nothing is streaming", () => {
    expect(chatReducer(initialChatState, { type: "failure", code: "network" })).toBe(initialChatState);
  });
});

describe("cancel (the user stopped the response)", () => {
  it("discards the partial answer without showing an error", () => {
    let state = chatReducer(submitted("質問"), { type: "event", event: { type: "delta", text: "途中" } });
    state = chatReducer(state, { type: "cancel" });

    expect(state.status).toBe("idle");
    expect(state.error).toBeNull();
    expect(state.messages.map((m) => m.content)).toEqual(["質問"]);
  });

  it("does nothing when nothing is streaming", () => {
    expect(chatReducer(initialChatState, { type: "cancel" })).toBe(initialChatState);
  });
});

describe("select and new", () => {
  it("select loads a stored conversation", () => {
    const state = chatReducer(initialChatState, { type: "select", conversationId: "c1", messages: stored });

    expect(state.conversationId).toBe("c1");
    expect(state.status).toBe("idle");
    expect(state.messages.map(({ role, content }) => ({ role, content }))).toEqual([
      { role: "user", content: "1+1は?" },
      { role: "assistant", content: "2です。" },
    ]);
  });

  it("select clears an error and replaces the current messages", () => {
    const failed = chatReducer(submitted("a"), { type: "failure", code: "network" });

    const state = chatReducer(failed, { type: "select", conversationId: "c1", messages: stored });

    expect(state.error).toBeNull();
    expect(state.messages).toHaveLength(2);
  });

  it("keys of loaded messages are distinct and do not collide with later ones", () => {
    let state = chatReducer(initialChatState, { type: "select", conversationId: "c1", messages: stored });
    state = chatReducer(state, { type: "submit", text: "次" });

    const keys = state.messages.map((m) => m.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("new starts an empty chat without a conversation", () => {
    const loaded = chatReducer(initialChatState, { type: "select", conversationId: "c1", messages: stored });

    const state = chatReducer(loaded, { type: "new" });

    expect(state).toMatchObject({ conversationId: null, messages: [], status: "idle", error: null });
  });

  it("select and new are ignored while streaming (switching would mix up answers)", () => {
    const streaming = submitted("q");

    expect(chatReducer(streaming, { type: "select", conversationId: "c1", messages: stored })).toBe(streaming);
    expect(chatReducer(streaming, { type: "new" })).toBe(streaming);
  });
});

describe("errorMessage", () => {
  it.each([
    ["llm_failed", "AIからの応答を取得できませんでした。もう一度お試しください。"],
    ["empty_response", "AIから空の応答が返りました。もう一度お試しください。"],
    ["network", "サーバーに接続できませんでした。接続を確認してもう一度お試しください。"],
    ["stream_interrupted", "応答が途中で途切れました。もう一度お試しください。"],
    ["conversation_not_found", "この会話が見つかりません。新しい会話を始めてください。"],
  ])("explains %s in Japanese", (code, text) => {
    expect(errorMessage(code)).toBe(text);
  });

  it.each(["internal", "server_misconfigured", "something_new", "constructor", "toString", "__proto__"])(
    "falls back to a generic Japanese message for %s without exposing the code",
    (code) => {
      const text = errorMessage(code);
      expect(text).toBe("エラーが発生しました。しばらくしてからもう一度お試しください。");
      expect(text).not.toContain(code);
    },
  );
});
