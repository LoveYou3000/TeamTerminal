import { defineConfig } from "drizzle-kit";

// 迁移由 `bun run db:generate` 生成到 apps/server/drizzle/，
// 再由 `bun run db:vendor` 内嵌到 src/db/migrations.generated.ts，随代码一起打包。
export default defineConfig({
  dialect: "sqlite",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
});
