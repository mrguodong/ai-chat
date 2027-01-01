"use client";

import { Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import type { ConversationSummary } from "@/lib/chat/client";
import { Button } from "@/components/ui/button";

const UNTITLED = "新しい会話";

interface ConversationListProps {
  conversations: ConversationSummary[];
  activeId: string | null;
  disabled: boolean;
  loadError: boolean;
  onSelect: (id: string) => void;
  onNew: () => void;
}

export function ConversationList({
  conversations,
  activeId,
  disabled,
  loadError,
  onSelect,
  onNew,
}: ConversationListProps) {
  return (
    <aside className="flex w-64 shrink-0 flex-col border-r bg-sidebar text-sidebar-foreground">
      <div className="p-3">
        <Button variant="outline" className="w-full" disabled={disabled} onClick={onNew}>
          <Plus />
          新しい会話
        </Button>
      </div>
      <nav aria-label="会話の履歴" className="flex-1 overflow-y-auto px-2 pb-3">
        {loadError && <p className="px-2 py-1 text-sm text-destructive">履歴を読み込めませんでした。</p>}
        {!loadError && conversations.length === 0 && (
          <p className="px-2 py-1 text-sm text-muted-foreground">履歴はまだありません。</p>
        )}
        <ul className="flex flex-col gap-1">
          {conversations.map((conversation) => (
            <li key={conversation.id}>
              <button
                type="button"
                disabled={disabled}
                aria-current={conversation.id === activeId ? "true" : undefined}
                onClick={() => onSelect(conversation.id)}
                className={cn(
                  "w-full truncate rounded-lg px-2.5 py-2 text-left text-sm transition-colors hover:bg-sidebar-accent disabled:opacity-50",
                  conversation.id === activeId && "bg-sidebar-accent font-medium",
                )}
              >
                {conversation.title ?? UNTITLED}
              </button>
            </li>
          ))}
        </ul>
      </nav>
    </aside>
  );
}
