/**
 * 打包客户端（桌面端 apps/client、CLI apps/cli）时读取并校验 .env.production 里的服务器地址。
 *
 * 服务器地址打包后无法修改，所以在这里把这几类问题拦住：
 * - 地址缺失，或不是合法的 http(s) 地址
 * - 地址还指向本机（多半是忘了改成正式地址）
 * - 文件里有 TT_SERVER_URL 以外的配置项：这个文件会原样打进包里，不能放别的配置
 *
 * 确实要打一个指向本机的包（例如验证打包流程）时，设置 TT_ALLOW_LOOPBACK_SERVER=1。
 */
import { readFileSync } from "node:fs";
import { normalizeBaseUrl, parseDotenv } from "@tt/shared";

export const SERVER_URL_KEY = "TT_SERVER_URL";

export interface ServerUrlOptions {
  /** .env.production 的文件系统路径。 */
  path: string;
  /** 在仓库里的路径，用在提示文字里。 */
  envFile: string;
  /** 提示文字里怎么称呼这个东西，例如「客户端」「CLI」。 */
  label: string;
  /** 产物叫什么，例如「安装包」「可执行文件」。 */
  bundle: string;
}

/** 读取并校验服务器地址；有问题时直接打印原因并以状态码 1 退出进程。 */
export function loadServerUrl(options: ServerUrlOptions): URL {
  const fail = (message: string): never => {
    console.error(`✘ ${options.label}配置检查未通过：${message}`);
    process.exit(1);
  };

  const env = parseDotenv(readEnvFile(options, fail));
  const raw = env[SERVER_URL_KEY]?.trim() ?? "";
  if (!raw) {
    fail(
      `${options.envFile} 里没有配置 ${SERVER_URL_KEY}。请填写 TeamTerminal 服务器的地址，例如 https://tt.example.com`,
    );
  }

  const url = parseUrl(raw, options, fail);

  const otherKeys = Object.keys(env).filter((key) => key !== SERVER_URL_KEY);
  if (otherKeys.length > 0) {
    fail(
      `${options.envFile} 里有${options.label}不认识的配置项：${otherKeys.join("、")}。` +
        `${options.label}只读 ${SERVER_URL_KEY}，而这个文件会原样打进${options.bundle}，不能放其他配置。`,
    );
  }

  const loopbackHosts = ["localhost", "127.0.0.1", "[::1]", "0.0.0.0"];
  const isLoopback = loopbackHosts.includes(url.hostname) || url.hostname.endsWith(".localhost");
  if (isLoopback && process.env.TT_ALLOW_LOOPBACK_SERVER !== "1") {
    fail(
      `${options.envFile} 的 ${SERVER_URL_KEY}「${raw}」指向本机。服务器地址打包后无法修改，请改成正式地址再打包；` +
        "确实要打指向本机的包时，设置 TT_ALLOW_LOOPBACK_SERVER=1。",
    );
  }

  const shown = url.toString().replace(/\/+$/, "");
  console.log(`✔ ${options.label}配置：${options.envFile} ${SERVER_URL_KEY} = ${shown}`);
  return url;
}

type Fail = (message: string) => never;

function readEnvFile(options: ServerUrlOptions, fail: Fail): string {
  try {
    return readFileSync(options.path, "utf8");
  } catch {
    return fail(`找不到 ${options.envFile}，打包要从这个文件里读服务器地址。`);
  }
}

function parseUrl(raw: string, options: ServerUrlOptions, fail: Fail): URL {
  try {
    return new URL(normalizeBaseUrl(raw));
  } catch (cause) {
    return fail(
      `${options.envFile} 的 ${SERVER_URL_KEY}「${raw}」无效：${cause instanceof Error ? cause.message : String(cause)}`,
    );
  }
}
