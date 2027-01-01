"use client";

import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";
import { errorMessage, type ChatError, type ChatMessage } from "@/lib/chat/chat-state";
import { Button } from "@/components/ui/button";
import { Markdown } from "./markdown";

interface MessageListProps {
  messages: ChatMessage[];
  streaming: boolean;
  error: ChatError | null;
  onRetry: (text: string) => void;
}

export function MessageList({ messages, streaming, error, onRetry }: MessageListProps) {
  const endRef = useRef<HTMLDivElement>(null);

  // Follow the newest text while it streams in.
  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: "end" });
  }, [messages, error]);

  return (
    <div className="flex-1 overflow-y-auto px-4 py-6" aria-live="polite">
      <div className="mx-auto flex max-w-3xl flex-col gap-4">
        {messages.length === 0 && (
          <p className="py-24 text-center text-muted-foreground">メッセージを送って会話を始めましょう。</p>
        )}
        {messages.map((message, index) => {
          const isUser = message.role === "user";
          const waiting = streaming && index === messages.length - 1 && message.content === "";
          return (
            <div key={message.key} className={cn("flex", isUser ? "justify-end" : "justify-start")}>
              <div
                data-role={message.role}
                className={cn(
                  "max-w-[85%] rounded-2xl px-4 py-2 text-sm leading-relaxed break-words",
                  isUser ? "bg-primary text-primary-foreground whitespace-pre-wrap" : "bg-muted text-foreground",
                )}
              >
                {waiting ? (
                  <span className="text-muted-foreground">考え中…</span>
                ) : isUser ? (
                  message.content
                ) : (
                  <Markdown>{message.content}</Markdown>
                )}
              </div>
            </div>
          );
        })}
        {error && (
          <div
            role="alert"
            className="flex flex-wrap items-center gap-3 rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive"
          >
            <span>{errorMessage(error.code)}</span>
            <Button variant="outline" size="sm" onClick={() => onRetry(error.retryText)}>
              再送
            </Button>
          </div>
        )}
        <div ref={endRef} />
      </div>
    </div>
  );
}
