/**
 * 把 CLI 打成各平台的单文件可执行程序 team-terminal（内嵌 Bun 运行时、ssh2 和构建期的服务器地址）。
 *
 *   bun run build:cli                                   # 默认四个目标
 *   bun run build:cli bun-linux-x64 bun-windows-x64     # 只打指定目标
 *
 * 产物：dist/team-terminal-<os>-<arch>。改名为 team-terminal 放进 PATH 即可使用；
 * 运行时不需要任何配置，服务器地址来自 apps/cli/.env.production，打包后无法修改
 * （与桌面端同一套检查，见 scripts/server-url.ts）。
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { loadServerUrl } from "./server-url";

const root = `${import.meta.dir}/..`;
const DIST_DIR = join(root, "dist");
const ENTRY = "apps/cli/src/index.ts";
const ENV_FILE = "apps/cli/.env.production";
const DEFAULT_TARGETS = ["bun-darwin-arm64", "bun-darwin-x64", "bun-linux-x64", "bun-linux-arm64"];
const targets = process.argv.length > 2 ? process.argv.slice(2) : DEFAULT_TARGETS;

loadServerUrl({
  path: join(root, ENV_FILE),
  envFile: ENV_FILE,
  label: "CLI",
  bundle: "可执行文件",
});

mkdirSync(DIST_DIR, { recursive: true });

for (const target of targets) {
  const name = target.replace(/^bun-/, "team-terminal-");
  console.log(`\n▸ 编译 ${target}`);
  const result = Bun.spawnSync({
    cmd: [
      process.execPath,
      "build",
      ENTRY,
      "--compile",
      "--production",
      `--target=${target}`,
      `--outfile=${join(DIST_DIR, name)}`,
    ],
    cwd: root,
    stdout: "inherit",
    stderr: "inherit",
  });
  if (result.exitCode !== 0) {
    process.exit(result.exitCode ?? 1);
  }
  console.log(`  → dist/${name}`);
}

console.log(`\n完成。把 dist/team-terminal-<os>-<arch> 改名为 team-terminal 放进 PATH 即可使用。`);
