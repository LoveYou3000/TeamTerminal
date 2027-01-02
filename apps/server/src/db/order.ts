import { desc, type SQL, sql } from "drizzle-orm";
import type { SQLiteColumn, SQLiteTable } from "drizzle-orm/sqlite-core";

/**
 * 「新的在前」的排序：先按时间倒序，时间相同的再按 rowid 倒序。
 * 时间戳只到毫秒，同一毫秒内会有多条；id 是随机 UUID，拿它当第二排序键，顺序就是随机的。
 * rowid 由 SQLite 在插入时递增分配，时间相同的行里后插入的 rowid 更大，排出来就是确定的。
 * 非唯一索引的最后一级键就是 rowid，所以这个排序可以直接走时间列上的索引。
 * 注意 rowid 必须带表名：多表 join 时裸写 rowid 会报 ambiguous column name。
 */
export function newestFirst(table: SQLiteTable, at: SQLiteColumn): SQL[] {
  return [desc(at), desc(sql`${table}.rowid`)];
}
