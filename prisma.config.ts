import { config } from "dotenv";
import { defineConfig } from "prisma/config";

// Next.js reads .env.local; load the same file so the Prisma CLI sees the same settings.
config({ path: ".env.local", quiet: true });

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    url: process.env.DATABASE_URL ?? "file:./dev.db",
  },
});
