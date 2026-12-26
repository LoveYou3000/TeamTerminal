import type { Database } from "bun:sqlite";
import { runInTransaction } from "./client";
import { MIGRATIONS, type MigrationFile } from "./migrations.generated";

const TABLE = "__drizzle_migrations";
const BREAKPOINT = "--> statement-breakpoint";

function sha256(text: string): string {
  return new Bun.CryptoHasher("sha256").update(text).digest("hex");
}

/** 按顺序应用尚未执行的迁移，每个迁移在一个事务里完成。返回这次新应用的迁移名。 */
export function applyMigrations(
  sqlite: Database,
  migrations: readonly MigrationFile[] = MIGRATIONS,
): string[] {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS ${TABLE} (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      hash TEXT NOT NULL,
      applied_at TEXT NOT NULL
    )
  `);

  const applied = new Set(
    sqlite
      .query<{ hash: string }, []>(`SELECT hash FROM ${TABLE}`)
      .all()
      .map((row) => row.hash),
  );
  const appliedNow: string[] = [];

  for (const migration of migrations) {
    const hash = sha256(migration.sql);
    if (applied.has(hash)) {
      continue;
    }
    runInTransaction(sqlite, () => {
      for (const statement of migration.sql.split(BREAKPOINT)) {
        const sql = statement.trim();
        if (sql) {
          sqlite.exec(sql);
        }
      }
      sqlite
        .query(`INSERT INTO ${TABLE} (hash, applied_at) VALUES (?, ?)`)
        .run(hash, new Date().toISOString());
    });
    appliedNow.push(migration.name);
  }

  return appliedNow;
}
