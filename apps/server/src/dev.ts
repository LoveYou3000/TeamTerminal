/**
 * 开发入口：admin 页面交给 Bun 的 HTML import，改动即时生效。
 *
 *   bun run dev              # 即 bun --hot apps/server/src/dev.ts
 */
import adminIndex from "../../admin/index.html";
import { startServer } from "./app-server";

await startServer({
  // admin 是单页应用（hash 路由），只需要这两个路径。
  adminRoutes: { "/admin": adminIndex, "/admin/": adminIndex },
  development: true,
});
