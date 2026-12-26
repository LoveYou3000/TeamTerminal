/**
 * 把 apps/server/drizzle/*.sql 内嵌到 apps/server/src/db/migrations.generated.ts。
 *
 *   bun run db:generate   # 先用 drizzle-kit 从 schema 生成 SQL
 *   bun run db:vendor     # 再把 SQL 内嵌进代码
 *
 * 这样 `bun build --compile` 打出的单文件可执行程序自带迁移，不依赖外部文件。
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = `${import.meta.dir}/../..`;
const migrationsDir = join(root, "apps/server/drizzle");
const outputFile = join(root, "apps/server/src/db/migrations.generated.ts");

const files = readdirSync(migrationsDir)
  .filter((name) => /^\d+.*\.sql$/.test(name))
  .sort();

if (files.length === 0) {
  console.error(`在 ${migrationsDir} 下没有找到迁移文件`);
  process.exit(1);
}

const entries = files.map(
  (name) => [name, readFileSync(join(migrationsDir, name), "utf8")] as const,
);
const body = entries
  .map(
    ([name, sql]) =>
      `  {\n    name: ${JSON.stringify(name)},\n    sql: ${JSON.stringify(sql)},\n  },`,
  )
  .join("\n");

const content = `// 由 scripts/dev/vendor-migrations.ts 生成，请勿手改。
// 来源：apps/server/drizzle/*.sql（bun run db:generate 生成，bun run db:vendor 重新内嵌）。

export interface MigrationFile {
  name: string;
  /** 以 "--> statement-breakpoint" 分隔的 SQL 语句。 */
  sql: string;
}

export const MIGRATIONS: readonly MigrationFile[] = [
${body}
];
`;

writeFileSync(outputFile, content);
console.log(
  `已内嵌 ${files.length} 个迁移：${files.join(", ")} → apps/server/src/db/migrations.generated.ts`,
);
