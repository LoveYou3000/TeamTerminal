/**
 * 用发布出来的 server 镜像重建本机的 server 容器。每次发版（推送 client-v* tag）之后，在部署机上跑一次。
 *
 *   bun run deploy                    # 部署当前仓库版本号对应的镜像（发版后 main 上的版本号就是刚发布的版本）
 *   bun run deploy --latest           # 部署 latest 标签
 *   bun run deploy 0.1.3              # 部署指定版本，回退时用
 *   bun run deploy --port 3000 --env-file <文件>   # 首次部署时指定端口和环境变量文件，之后会记住
 *   bun run deploy --tz UTC                       # 指定容器时区，默认用部署机的时区
 *
 * 步骤：拉镜像 → 停掉并删除旧容器 → 用新镜像启动 → 等 /api/health 就绪并核对版本号。
 * 数据在命名卷 teamterminal-data 里，重建容器不影响；端口、环境变量文件和时区记在容器的 label 上，之后的部署沿用。
 * 新容器没能在超时前就绪时，会打印它的日志、把旧镜像的容器启动回来，并以非 0 退出。
 *
 * 镜像名从 git remote 推出来（git@github.com:<用户名>/<仓库名>.git → ghcr.io/<用户名>/<仓库名>/server），
 * 也可以用环境变量 TT_SERVER_IMAGE 整体指定（不带标签）。
 */
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = `${import.meta.dir}/..`;
const CONTAINER = "teamterminal";
const VOLUME = "teamterminal-data";
const DEFAULT_PORT = 3000;
/** 容器里 server 监听的端口（镜像里 PORT=3000）。 */
const CONTAINER_PORT = 3000;
const READY_TIMEOUT_MS = 60_000;
const LABEL_PORT = "tt.port";
const LABEL_ENV_FILE = "tt.env-file";
const LABEL_TZ = "tt.tz";

/** docker run 需要的运行参数。 */
interface RunOptions {
  /** 宿主机上映射的端口。 */
  port: number;
  /** 传给 docker run --env-file 的文件，里面是 TT_* 配置项；没有就是 null。 */
  envFile: string | null;
  /** 容器的时区（IANA 名称，如 Asia/Shanghai），通过 TZ 环境变量传入；不设就是镜像默认的 UTC。 */
  tz: string | null;
}

interface DeployOptions extends RunOptions {
  /** 镜像标签：版本号或 latest。 */
  tag: string;
  /** 命令行是否明确给了端口 / 环境变量文件 / 时区。 */
  portGiven: boolean;
  envFileGiven: boolean;
  tzGiven: boolean;
}

function fail(message: string): never {
  console.error(`错误：${message}`);
  process.exit(1);
}

/** 跑一条 docker 命令。capture 为 true 时返回标准输出（去掉首尾空白），否则直接透传；失败时退出。 */
function docker(args: string[], capture = false): string {
  let result: ReturnType<typeof Bun.spawnSync>;
  try {
    result = Bun.spawnSync({
      cmd: ["docker", ...args],
      stdout: capture ? "pipe" : "inherit",
      stderr: "inherit",
    });
  } catch (error) {
    fail(`运行 docker 失败：${error instanceof Error ? error.message : String(error)}`);
  }
  if (result.exitCode !== 0) {
    fail(`docker ${args.join(" ")} 失败（退出码 ${result.exitCode ?? "?"}）`);
  }
  return capture ? new TextDecoder().decode(result.stdout).trim() : "";
}

function parseArgs(argv: string[]): DeployOptions {
  let tag: string | null = null;
  let port = DEFAULT_PORT;
  let envFile: string | null = null;
  let tz: string | null = null;
  let portGiven = false;
  let envFileGiven = false;
  let tzGiven = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? "";
    const value = argv[i + 1];
    if (arg === "--latest") {
      tag = "latest";
    } else if (arg === "--port" || arg === "--env-file" || arg === "--tz") {
      if (value === undefined || value.startsWith("-")) {
        fail(`${arg} 后面要跟一个值`);
      }
      i++;
      if (arg === "--port") {
        port = Number(value);
        portGiven = true;
      } else if (arg === "--env-file") {
        envFile = resolve(value);
        envFileGiven = true;
      } else {
        tz = value;
        tzGiven = true;
      }
    } else if (arg.startsWith("-")) {
      fail(`不认识的参数 ${arg}`);
    } else if (tag === null) {
      tag = arg;
    } else {
      fail(`多余的参数 ${arg}`);
    }
  }
  if (tag === null) {
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
      version?: string;
    };
    tag = pkg.version ?? fail("package.json 里没有 version");
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    fail("--port 后面要是一个端口号");
  }
  if (envFile !== null && !existsSync(envFile)) {
    fail(`找不到环境变量文件 ${envFile}`);
  }
  if (tz !== null && !isTimeZone(tz)) {
    fail(`--tz 后面要是合法的时区名（例如 Asia/Shanghai、UTC），收到的是 ${tz}`);
  }
  return { tag, port, envFile, tz, portGiven, envFileGiven, tzGiven };
}

/** 是不是合法的 IANA 时区名（如 Asia/Shanghai、UTC）。 */
function isTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat(undefined, { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** 部署机的时区（IANA 名称），取不到时返回 null。 */
function hostTimeZone(): string | null {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
}

/** 镜像名（不含标签）。 */
function imageRepository(): string {
  const override = process.env.TT_SERVER_IMAGE;
  if (override) {
    return override;
  }
  let url = "";
  try {
    const remote = Bun.spawnSync({
      cmd: ["git", "remote", "get-url", "origin"],
      cwd: root,
      stdout: "pipe",
      stderr: "ignore",
    });
    if (remote.exitCode === 0) {
      url = new TextDecoder().decode(remote.stdout).trim();
    }
  } catch {
    // 下面按推不出来处理
  }
  const repo = /(?:git@github\.com:|https?:\/\/github\.com\/)(.+?)(?:\.git)?\/?$/i.exec(url)?.[1];
  if (!repo) {
    fail(
      "从 git remote get-url origin 推不出 GitHub 仓库，请用环境变量 TT_SERVER_IMAGE 指定镜像名（不带标签）",
    );
  }
  return `ghcr.io/${repo.toLowerCase()}/server`;
}

/** 现有容器的 ID，没有容器时返回 null。 */
function containerId(): string | null {
  return (
    docker(["ps", "-a", "--filter", `name=^/${CONTAINER}$`, "--format", "{{.ID}}"], true) || null
  );
}

function containerState(): string {
  return docker(["inspect", "--format", "{{.State.Status}}", CONTAINER], true);
}

function startContainer(image: string, options: RunOptions): void {
  const envFlags = options.envFile
    ? ["--label", `${LABEL_ENV_FILE}=${options.envFile}`, "--env-file", options.envFile]
    : [];
  const tzFlags = options.tz
    ? ["--label", `${LABEL_TZ}=${options.tz}`, "-e", `TZ=${options.tz}`]
    : [];
  docker([
    "run",
    "-d",
    "--name",
    CONTAINER,
    "--restart",
    "unless-stopped",
    "-p",
    `${options.port}:${CONTAINER_PORT}`,
    "-v",
    `${VOLUME}:/data`,
    "--label",
    `${LABEL_PORT}=${options.port}`,
    ...envFlags,
    ...tzFlags,
    image,
  ]);
}

/** 等到容器里的 server 能应答 /api/health；容器退出或超时返回 null。 */
async function waitUntilReady(port: number): Promise<{ version: string } | null> {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (containerId() === null || containerState() !== "running") {
      return null;
    }
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/health`, {
        signal: AbortSignal.timeout(2000),
      });
      if (response.ok) {
        const health = (await response.json()) as { version?: string };
        if (health.version) {
          return { version: health.version };
        }
      }
    } catch {
      // 还没监听，下一轮再试
    }
    await Bun.sleep(1000);
  }
  return null;
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const image = `${imageRepository()}:${options.tag}`;
  const run: RunOptions = { port: options.port, envFile: options.envFile, tz: options.tz };

  // 旧容器的端口、环境变量文件和时区沿用，命令行明确给了则以命令行为准
  let previousImage: string | null = null;
  let previousImageId: string | null = null;
  let labels: Record<string, string | undefined> = {};
  if (containerId() !== null) {
    const rawLabels = docker(["inspect", "--format", "{{json .Config.Labels}}", CONTAINER], true);
    labels = (rawLabels && rawLabels !== "null" ? JSON.parse(rawLabels) : {}) as Record<
      string,
      string | undefined
    >;
    const oldPort = Number(labels[LABEL_PORT]);
    if (!options.portGiven && Number.isInteger(oldPort)) {
      run.port = oldPort;
    }
    if (!options.envFileGiven && labels[LABEL_ENV_FILE]) {
      run.envFile = labels[LABEL_ENV_FILE];
    }
    if (!options.tzGiven) {
      // 没指定过时区（比如更早的版本建的容器）就用部署机的
      run.tz = labels[LABEL_TZ] ?? hostTimeZone();
    }
    previousImage = docker(["inspect", "--format", "{{.Config.Image}}", CONTAINER], true);
    previousImageId = docker(["inspect", "--format", "{{.Image}}", CONTAINER], true);
  }

  console.log(`镜像：${image}`);
  console.log(
    `容器：${CONTAINER}，端口 ${run.port} → ${CONTAINER_PORT}，时区 ${run.tz ?? "镜像默认（UTC）"}，数据卷 ${VOLUME}\n`,
  );

  console.log("▸ 拉取镜像");
  docker(["pull", image]);
  docker(["volume", "create", VOLUME]);

  // 镜像和运行参数都没变、容器也在跑，就不用动
  const imageId = docker(["image", "inspect", "--format", "{{.Id}}", image], true);
  const sameOptions =
    Number(labels[LABEL_PORT]) === run.port &&
    (labels[LABEL_ENV_FILE] ?? null) === run.envFile &&
    (labels[LABEL_TZ] ?? null) === run.tz;
  if (previousImageId === imageId && sameOptions && containerState() === "running") {
    console.log(`\n${CONTAINER} 已经在运行这个镜像（${previousImage}），不需要更新。`);
    return;
  }
  if (previousImageId === imageId) {
    console.log("\n运行参数（端口 / 环境变量文件 / 时区）有变化，用同一个镜像重建容器");
  }

  if (containerId() !== null) {
    console.log(`\n▸ 停掉旧容器（${previousImage}）`);
    docker(["rm", "-f", CONTAINER]);
  }

  console.log("▸ 启动新容器");
  startContainer(image, run);

  const health = await waitUntilReady(run.port);
  if (health && (options.tag === "latest" || health.version === options.tag)) {
    console.log(`\nserver ${health.version} 已启动：${image}`);
    console.log(`  健康检查：http://127.0.0.1:${run.port}/api/health`);
    return;
  }

  const why = health
    ? `版本是 ${health.version}，与标签 ${options.tag} 不符`
    : `${READY_TIMEOUT_MS / 1000} 秒内没有就绪`;
  console.error(`\n新容器没有正常就绪（${why}），它的日志：`);
  docker(["logs", "--tail", "50", CONTAINER]);
  docker(["rm", "-f", CONTAINER]);

  if (!previousImage) {
    fail("部署失败");
  }
  console.error(`\n把旧镜像 ${previousImage} 启动回来`);
  startContainer(previousImage, run);
  const restored = await waitUntilReady(run.port);
  fail(
    restored
      ? `部署失败，已恢复到 ${previousImage}`
      : `部署失败，旧版本 ${previousImage} 也没能启动，请查看 docker logs ${CONTAINER}`,
  );
}

await main();
