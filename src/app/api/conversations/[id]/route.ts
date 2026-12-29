import { connection } from "next/server";
import { createConversationHandlers } from "@/lib/chat/conversations";
import { getHistory } from "@/lib/chat/runtime";

const handlers = createConversationHandlers({ getHistory });

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  // See ../route.ts: read request-time data so this is never prerendered.
  await connection();
  return handlers.get(request, context);
}
