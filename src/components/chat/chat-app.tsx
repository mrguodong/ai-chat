"use client";

import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { chatReducer, initialChatState } from "@/lib/chat/chat-state";
import {
  ChatRequestError,
  getConversation,
  listConversations,
  sendMessage,
  type ConversationSummary,
} from "@/lib/chat/client";
import { Composer } from "./composer";
import { ConversationList } from "./conversation-list";
import { MessageList } from "./message-list";

function isAbort(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { name?: unknown }).name === "AbortError";
}

export function ChatApp() {
  const [state, dispatch] = useReducer(chatReducer, initialChatState);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [listFailed, setListFailed] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const selectRequestRef = useRef(0);
  const streaming = state.status === "streaming";

  const refreshList = useCallback(async () => {
    try {
      setConversations(await listConversations());
      setListFailed(false);
    } catch {
      setListFailed(true);
    }
  }, []);

  // Load the history once on mount (ignored if the screen is gone by then).
  useEffect(() => {
    let cancelled = false;
    listConversations().then(
      (list) => {
        if (cancelled) return;
        setConversations(list);
        setListFailed(false);
      },
      () => {
        if (!cancelled) setListFailed(true);
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  // Stop an unfinished request if the screen goes away.
  useEffect(() => () => abortRef.current?.abort(), []);

  const send = useCallback(
    async (text: string) => {
      if (streaming || text.trim() === "") return;
      const controller = new AbortController();
      abortRef.current = controller;
      dispatch({ type: "submit", text });
      try {
        for await (const event of sendMessage({
          message: text,
          conversationId: state.conversationId ?? undefined,
          signal: controller.signal,
        })) {
          dispatch({ type: "event", event });
        }
      } catch (error) {
        if (isAbort(error)) {
          dispatch({ type: "cancel" });
        } else {
          dispatch({ type: "failure", code: error instanceof ChatRequestError ? error.code : "internal" });
        }
      } finally {
        abortRef.current = null;
        void refreshList();
      }
    },
    [streaming, state.conversationId, refreshList],
  );

  const select = useCallback(async (id: string) => {
    const request = ++selectRequestRef.current;
    try {
      const conversation = await getConversation(id);
      // A newer click wins; ignore a slow earlier response.
      if (request === selectRequestRef.current) {
        dispatch({ type: "select", conversationId: conversation.id, messages: conversation.messages });
      }
    } catch {
      if (request === selectRequestRef.current) setListFailed(true);
    }
  }, []);

  return (
    <div className="flex h-dvh">
      <ConversationList
        conversations={conversations}
        activeId={state.conversationId}
        disabled={streaming}
        loadError={listFailed}
        onSelect={(id) => void select(id)}
        onNew={() => {
          selectRequestRef.current++;
          dispatch({ type: "new" });
        }}
      />
      <main className="flex min-w-0 flex-1 flex-col">
        <MessageList messages={state.messages} streaming={streaming} error={state.error} onRetry={(text) => void send(text)} />
        <Composer streaming={streaming} onSubmit={(text) => void send(text)} onStop={() => abortRef.current?.abort()} />
      </main>
    </div>
  );
}
