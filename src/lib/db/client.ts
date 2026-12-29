import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { PrismaClient } from "@/generated/prisma/client";

// Kept on globalThis so Next.js dev-mode hot reloads do not open a new connection each time.
const globalForPrisma = globalThis as unknown as { __aiChatPrisma?: PrismaClient };

const DEFAULT_DATABASE_URL = "file:./dev.db";

export function getPrisma(): PrismaClient {
  globalForPrisma.__aiChatPrisma ??= new PrismaClient({
    adapter: new PrismaBetterSqlite3({ url: process.env.DATABASE_URL?.trim() || DEFAULT_DATABASE_URL }),
  });
  return globalForPrisma.__aiChatPrisma;
}
