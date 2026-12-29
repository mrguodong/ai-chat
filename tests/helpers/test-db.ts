import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import Database from "better-sqlite3";
import { PrismaClient } from "@/generated/prisma/client";

const MIGRATIONS_DIR = path.resolve(import.meta.dirname, "../../prisma/migrations");

export interface TestDatabase {
  /** Opens a new client on the same database file (e.g. to simulate an app restart). */
  createClient(): PrismaClient;
  cleanup(): Promise<void>;
}

/**
 * A throw-away SQLite file with the project's real migrations applied.
 * No mocking: tests exercise the same schema and driver as production.
 */
export function createTestDatabase(): TestDatabase {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ai-chat-test-"));
  const file = path.join(dir, "test.db");

  const raw = new Database(file);
  const migrations = fs
    .readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  for (const name of migrations) {
    raw.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, name, "migration.sql"), "utf8"));
  }
  raw.close();

  const clients: PrismaClient[] = [];
  const url = `file:${file.replaceAll("\\", "/")}`;

  return {
    createClient() {
      const client = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url }) });
      clients.push(client);
      return client;
    },
    async cleanup() {
      await Promise.all(clients.map((c) => c.$disconnect()));
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    },
  };
}
