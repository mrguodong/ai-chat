import type { PrismaClient } from "@/generated/prisma/client";

export type MessageRole = "user" | "assistant";

export interface ConversationSummary {
  id: string;
  title: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface StoredMessage {
  id: number;
  conversationId: string;
  role: MessageRole;
  content: string;
  createdAt: Date;
}

export interface ConversationWithMessages extends ConversationSummary {
  messages: StoredMessage[];
}

export type HistoryErrorCode = "not_found" | "invalid";

export class HistoryError extends Error {
  readonly code: HistoryErrorCode;

  constructor(code: HistoryErrorCode, message: string) {
    super(message);
    this.name = "HistoryError";
    this.code = code;
  }
}

export interface HistoryRepository {
  createConversation(input?: { title?: string | null }): Promise<ConversationSummary>;
  /** Most recently updated first. Does not load messages. */
  listConversations(): Promise<ConversationSummary[]>;
  /** Messages are in the order they were added. Returns null when the id is unknown. */
  getConversation(id: string): Promise<ConversationWithMessages | null>;
  addMessage(conversationId: string, input: { role: MessageRole; content: string }): Promise<StoredMessage>;
}

export interface HistoryRepositoryOptions {
  /** Injectable clock; defaults to the current time. */
  now?: () => Date;
}

const ROLES: readonly string[] = ["user", "assistant"] satisfies MessageRole[];

function toSummary(row: ConversationSummary): ConversationSummary {
  return { id: row.id, title: row.title, createdAt: row.createdAt, updatedAt: row.updatedAt };
}

function toMessage(row: { id: number; conversationId: string; role: string; content: string; createdAt: Date }): StoredMessage {
  return {
    id: row.id,
    conversationId: row.conversationId,
    role: row.role as MessageRole,
    content: row.content,
    createdAt: row.createdAt,
  };
}

export function createHistoryRepository(
  prisma: PrismaClient,
  options: HistoryRepositoryOptions = {},
): HistoryRepository {
  const now = options.now ?? (() => new Date());

  return {
    async createConversation(input = {}) {
      const at = now();
      const title = input.title?.trim() || null;
      const row = await prisma.conversation.create({
        data: { title, createdAt: at, updatedAt: at },
      });
      return toSummary(row);
    },

    async listConversations() {
      const rows = await prisma.conversation.findMany({
        orderBy: [{ updatedAt: "desc" }, { createdAt: "desc" }, { id: "desc" }],
      });
      return rows.map(toSummary);
    },

    async getConversation(id) {
      const row = await prisma.conversation.findUnique({
        where: { id },
        include: { messages: { orderBy: { id: "asc" } } },
      });
      if (!row) {
        return null;
      }
      return { ...toSummary(row), messages: row.messages.map(toMessage) };
    },

    async addMessage(conversationId, { role, content }) {
      if (!ROLES.includes(role)) {
        throw new HistoryError("invalid", `Unsupported message role: ${JSON.stringify(role)}`);
      }
      if (typeof content !== "string" || content.trim().length === 0) {
        throw new HistoryError("invalid", "Message content must not be empty");
      }

      const at = now();
      // One transaction: touching the conversation also proves it exists, so a
      // message can never be stored for a missing conversation.
      return prisma.$transaction(async (tx) => {
        const touched = await tx.conversation.updateMany({
          where: { id: conversationId },
          data: { updatedAt: at },
        });
        if (touched.count === 0) {
          throw new HistoryError("not_found", "Conversation not found");
        }
        const row = await tx.message.create({
          data: { conversationId, role, content, createdAt: at },
        });
        return toMessage(row);
      });
    },
  };
}
