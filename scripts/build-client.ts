/**
 * 构建桌面前端：检查客户端配置 → 清空上一次的产物 → 打包到 apps/client/dist。
 * Tauri 构建前会自动调用（apps/client/package.json 的 build 脚本）。
 *
 *   bun scripts/build-client.ts
 *
 * 服务器地址写在 apps/client/app.config.json，打包后无法修改，所以在这里把两类问题拦住：
 * - 地址缺失，或不是合法的 http(s) 地址
 * - 地址还指向本机（多半是忘了改成正式地址）
 *
 * 确实要打一个指向本机的包（例如验证打包流程）时，设置 TT_ALLOW_LOOPBACK_SERVER=1。
 */
import { rmSync } from "node:fs";
import { normalizeBaseUrl } from "@tt/shared";
import appConfig from "../apps/client/app.config.json";

const CLIENT_DIR = `${import.meta.dir}/../apps/client`;
const DIST_DIR = `${CLIENT_DIR}/dist`;
const CONFIG_FILE = "apps/client/app.config.json";

function fail(message: string): never {
  console.error(`✘ 客户端配置检查未通过：${message}`);
  process.exit(1);
}

function parseServerUrl(raw: string): URL {
  try {
    return new URL(normalizeBaseUrl(raw));
  } catch (cause) {
    return fail(
      `${CONFIG_FILE} 的 serverUrl「${raw}」无效：${cause instanceof Error ? cause.message : String(cause)}`,
    );
  }
}

const raw = typeof appConfig.serverUrl === "string" ? appConfig.serverUrl.trim() : "";
if (!raw) {
  fail(
    `${CONFIG_FILE} 里没有配置 serverUrl。请填写 TeamTerminal 服务器的地址，例如 https://tt.example.com`,
  );
}

const url = parseServerUrl(raw);

const loopbackHosts = ["localhost", "127.0.0.1", "[::1]", "0.0.0.0"];
const isLoopback = loopbackHosts.includes(url.hostname) || url.hostname.endsWith(".localhost");
if (isLoopback && process.env.TT_ALLOW_LOOPBACK_SERVER !== "1") {
  fail(
    `${CONFIG_FILE} 的 serverUrl「${raw}」指向本机。服务器地址打包后无法修改，请改成正式地址再打包；` +
      "确实要打指向本机的包时，设置 TT_ALLOW_LOOPBACK_SERVER=1。",
  );
}
console.log(`✔ 客户端配置：serverUrl = ${url.toString().replace(/\/+$/, "")}`);

// bun build 不会删除上一次的文件，旧脚本留在 dist 里会被一起打进安装包。
rmSync(DIST_DIR, { recursive: true, force: true });

const result = Bun.spawnSync({
  cmd: [process.execPath, "build", "index.html", "--production", "--outdir", "dist"],
  cwd: CLIENT_DIR,
  stdout: "inherit",
  stderr: "inherit",
});
process.exit(result.exitCode);
