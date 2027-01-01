// Starts every E2E run from an empty database file (gitignored via *.db).
import { rmSync } from "node:fs";

for (const file of ["e2e.db", "e2e.db-journal", "e2e.db-wal", "e2e.db-shm"]) {
  rmSync(file, { force: true });
}
