/**
 * 构建桌面前端：检查客户端配置 → 清空上一次的产物 → 打包到 apps/client/dist。
 * Tauri 构建前会自动调用（apps/client/package.json 的 build 脚本）。
 *
 *   bun scripts/build-client.ts
 *
 * 打包读的是 apps/client/.env.production（本地开发读 .env.development，见 apps/client/src/config.ts）。
 * 服务器地址打包后无法修改，所以先做一遍检查（见 scripts/server-url.ts）。
 */
import { rmSync } from "node:fs";
import { loadServerUrl } from "./server-url";

const CLIENT_DIR = `${import.meta.dir}/../apps/client`;
const DIST_DIR = `${CLIENT_DIR}/dist`;
const ENV_FILE = "apps/client/.env.production";

loadServerUrl({
  path: `${CLIENT_DIR}/.env.production`,
  envFile: ENV_FILE,
  label: "客户端",
  bundle: "安装包",
});

// bun build 不会删除上一次的文件，旧脚本留在 dist 里会被一起打进安装包。
rmSync(DIST_DIR, { recursive: true, force: true });

const result = Bun.spawnSync({
  cmd: [process.execPath, "build", "index.html", "--production", "--outdir", "dist"],
  cwd: CLIENT_DIR,
  stdout: "inherit",
  stderr: "inherit",
});
process.exit(result.exitCode);
