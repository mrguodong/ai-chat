import { createChatHandler } from "@/lib/chat/handler";
import { getChatService } from "@/lib/chat/runtime";

// POST handlers are never cached, so no segment config is needed
// (Cache Components, the Next.js 16 default, does not allow `dynamic`/`revalidate` exports here).
export const POST = createChatHandler({ getService: getChatService });
