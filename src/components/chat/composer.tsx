"use client";

import { useState, type KeyboardEvent } from "react";
import { ArrowUp, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

interface ComposerProps {
  streaming: boolean;
  onSubmit: (text: string) => void;
  onStop: () => void;
}

export function Composer({ streaming, onSubmit, onStop }: ComposerProps) {
  const [text, setText] = useState("");
  const canSend = !streaming && text.trim() !== "";

  function submit() {
    if (!canSend) return;
    onSubmit(text);
    setText("");
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // Enter sends; Shift+Enter adds a line. Enter that confirms an IME conversion (Japanese input) must not send.
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit();
    }
  }

  return (
    <form
      className="flex items-end gap-2 border-t p-4"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <Textarea
        aria-label="メッセージ"
        placeholder="メッセージを入力(Enterで送信、Shift+Enterで改行)"
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={handleKeyDown}
        className="max-h-48 min-h-10 resize-none"
        rows={1}
      />
      {streaming ? (
        <Button type="button" variant="outline" size="icon-lg" aria-label="停止" onClick={onStop}>
          <Square />
        </Button>
      ) : (
        <Button type="submit" size="icon-lg" aria-label="送信" disabled={!canSend}>
          <ArrowUp />
        </Button>
      )}
    </form>
  );
}
