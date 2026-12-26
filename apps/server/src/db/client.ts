import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { type BunSQLiteDatabase, drizzle } from "drizzle-orm/bun-sqlite";

export type DrizzleDb = BunSQLiteDatabase;

export interface DatabaseHandle {
  /** 原生的 bun:sqlite 连接，迁移和少数原生 SQL 会用到。 */
  sqlite: Database;
  db: DrizzleDb;
}

export function openDatabase(path: string): DatabaseHandle {
  mkdirSync(dirname(path), { recursive: true });
  const sqlite = new Database(path, { create: true, strict: true });
  sqlite.exec("PRAGMA journal_mode = WAL;");
  sqlite.exec("PRAGMA foreign_keys = ON;");
  sqlite.exec("PRAGMA busy_timeout = 5000;");
  return { sqlite, db: drizzle(sqlite) };
}

/**
 * 在一个事务里执行多条语句。
 * 不用 bun:sqlite 的 `transaction(fn)`：不同版本对「是否立即执行」的语义不一致，直接写 BEGIN/COMMIT 最稳妥。
 * 同一连接上的所有语句（包括 drizzle 发出的）都会落在这个事务里。
 */
export function runInTransaction(sqlite: Database, statements: () => void): void {
  sqlite.exec("BEGIN IMMEDIATE");
  try {
    statements();
    sqlite.exec("COMMIT");
  } catch (error) {
    sqlite.exec("ROLLBACK");
    throw error;
  }
}
