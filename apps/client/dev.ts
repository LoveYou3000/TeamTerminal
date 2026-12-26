/** 本地开发服务器（`bun run dev` / `bun dev.ts`）：端口必须与 tauri.conf.json 的 devUrl 一致。 */
import index from "./index.html";

const server = Bun.serve({
  port: 1420,
  routes: {
    "/": index,
  },
  development: { hmr: true },
});

void server;
console.log("[client] 开发服务器已启动：http://localhost:1420");
console.log("[client] Ctrl+C 退出。");
