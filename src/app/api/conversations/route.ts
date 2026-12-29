import { connection } from "next/server";
import { createConversationHandlers } from "@/lib/chat/conversations";
import { getHistory } from "@/lib/chat/runtime";

const handlers = createConversationHandlers({ getHistory });

export async function GET(request: Request) {
  // With Cache Components a GET handler is prerendered at build time unless it reads
  // request-time data. The list changes with every chat message, so opt out explicitly.
  await connection();
  return handlers.list(request);
}
