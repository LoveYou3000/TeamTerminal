/**
 * 生产入口：admin 页面从静态目录提供（与打包产物放在一起）。
 *
 *   bun run build          # 构建 server 与 admin 到 dist/server
 *   NODE_ENV=production bun dist/server/index.js
 *
 * 开发请用 dev.ts（bun run dev），它带热更新。
 */
import { startServer } from "./app-server";

await startServer({
  // 打包后本文件位于 dist/server/index.js，admin 页面在它旁边的 admin/ 目录。
  adminDir: `${import.meta.dir}/admin`,
  development: process.env.NODE_ENV !== "production",
});
