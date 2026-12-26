/**
 * 把 server 打成各平台的单文件可执行程序（内嵌 Bun 运行时、admin 页面和数据库迁移）。
 *
 *   bun run build:binaries
 *   bun run build:binaries bun-linux-x64 bun-darwin-arm64   # 只打指定目标
 *
 * 产物：dist/teamterminal-server-<os>-<arch>，运行时只需要一个数据目录（默认 ./data）。
 *
 * 做法：先把 admin 页面构建到 dist/server/admin，再生成一个入口文件，
 * 用 `import ... with { type: "file" }` 把这些文件内嵌进可执行程序。
 */
import { mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

const root = `${import.meta.dir}/..`;
const dist = join(root, "dist");
const adminDist = join(dist, "server/admin");
const entrySource = join(root, "apps/server/src/index.ts");

const DEFAULT_TARGETS = ["bun-linux-x64", "bun-linux-arm64", "bun-darwin-arm64"];
const targets = process.argv.length > 2 ? process.argv.slice(2) : DEFAULT_TARGETS;

function run(label: string, args: string[]): void {
  console.log(`\n▸ ${label}`);
  const result = Bun.spawnSync({
    cmd: [process.execPath, ...args],
    cwd: root,
    stdout: "inherit",
    stderr: "inherit",
  });
  if (result.exitCode !== 0) {
    process.exit(result.exitCode ?? 1);
  }
}

/** 列出目录下的所有文件，返回相对路径（统一用 / 分隔）。 */
function listFiles(dir: string, prefix = ""): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    const rel = prefix ? `${prefix}/${name}` : name;
    return statSync(full).isDirectory() ? listFiles(full, rel) : [rel];
  });
}

mkdirSync(dist, { recursive: true });

// 1) admin 页面 → dist/server/admin（HTML 里的相对引用由打包器改写好）
run("构建 admin 页面", [
  "build",
  "apps/admin/index.html",
  "--production",
  "--outdir",
  "dist/server/admin",
]);

// 2) 普通构建（可以直接用 bun 运行，不需要内嵌）
run("构建 server", [
  "build",
  entrySource,
  "--target=bun",
  "--production",
  "--outdir",
  "dist/server",
]);

// 3) 生成内嵌入口：把 admin 的每个文件作为内嵌资源引入
const files = listFiles(adminDist);
if (files.length === 0 || !files.includes("index.html")) {
  console.error("admin 构建产物为空");
  process.exit(1);
}
const generatedEntry = join(dist, "server-entry.ts");
const imports = files
  .map((file, index) => `import asset${index} from "./server/admin/${file}" with { type: "file" };`)
  .join("\n");
const mapping = files
  .map((file, index) => `  ${JSON.stringify(file)}: String(asset${index}),`)
  .join("\n");
writeFileSync(
  generatedEntry,
  [
    "// 由 scripts/build-server-binaries.ts 生成，请勿手改。",
    'import { startServer } from "../apps/server/src/app-server";',
    imports,
    "",
    "await startServer({",
    "  adminFiles: {",
    mapping,
    "  },",
    "  development: false,",
    "});",
    "",
  ].join("\n"),
);

// 4) 每个目标平台打一个可执行文件
for (const target of targets) {
  const name = target.replace(/^bun-/, "teamterminal-server-");
  run(`编译 ${target}`, [
    "build",
    relative(root, generatedEntry),
    "--compile",
    `--target=${target}`,
    `--outfile=${relative(root, join(dist, name))}`,
  ]);
  console.log(`  → dist/${name}`);
}

console.log(`\n完成。已内嵌 ${files.length} 个 admin 文件：${files.join(", ")}`);
