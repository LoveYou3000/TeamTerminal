/**
 * 本地假主机：在本机起一个 SSH 服务，用来开发和测试 client。
 *
 *   bun run dev:sshd                 # 监听 127.0.0.1:2222
 *   PORT=2300 bun run dev:sshd
 *
 * 它只是个假的 SSH 服务，不是真实主机：
 * - 任意用户名都能登录；密码认证只要密码非空就通过，公钥认证一律通过
 * - 登录后进入本机当前用户的登录 shell（真实 PTY）
 * - sftp 子系统交给系统 OpenSSH 自带的 sftp-server（和 sshd 的 Subsystem 配置一样），
 *   所以文件面板操作的是本机当前用户的文件
 * - 只监听回环地址
 *
 * 主机密钥首次运行时用 ssh-keygen 生成，缓存在 node_modules/.cache 下。
 */
import { existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type {
  AuthContext,
  ExecInfo,
  PseudoTtyInfo,
  Session,
  SubsystemInfo,
  WindowChangeInfo,
} from "ssh2";
import { Server } from "ssh2";

const HOST = "127.0.0.1";
const PORT = Number(process.env.PORT ?? 2222);
const SHELL = process.env.FAKE_SSHD_SHELL ?? process.env.SHELL ?? "/bin/bash";
const HOST_KEY_FILE = `${import.meta.dir}/../../node_modules/.cache/teamterminal/fake-sshd-host-key`;
const SHELL_ENV = { ...process.env, TERM: "xterm-256color" };

/** 各发行版里 sftp-server 的常见位置；FAKE_SSHD_SFTP_SERVER 可以直接指定。 */
const SFTP_SERVER_CANDIDATES = [
  process.env.FAKE_SSHD_SFTP_SERVER,
  "/usr/libexec/sftp-server", // macOS
  "/usr/lib/openssh/sftp-server", // Debian / Ubuntu
  "/usr/libexec/openssh/sftp-server", // Fedora / RHEL
  "/usr/lib/ssh/sftp-server", // Arch / Alpine
];

function findSftpServer(): string | null {
  for (const candidate of SFTP_SERVER_CANDIDATES) {
    if (candidate && existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

const sftpServer = findSftpServer();

const SIGNALS: Record<string, NodeJS.Signals> = {
  CRLF: "SIGINT",
  INT: "SIGINT",
  TERM: "SIGTERM",
  HUP: "SIGHUP",
  KILL: "SIGKILL",
  QUIT: "SIGQUIT",
};

/** 用 ssh-keygen 生成 OpenSSH 格式的 Ed25519 密钥（ssh2 不支持 PKCS#8 格式）。 */
async function loadHostKey(): Promise<string> {
  if (!(await Bun.file(HOST_KEY_FILE).exists())) {
    mkdirSync(dirname(HOST_KEY_FILE), { recursive: true });
    const result = Bun.spawnSync([
      "ssh-keygen",
      "-q",
      "-t",
      "ed25519",
      "-N",
      "",
      "-C",
      "teamterminal-fake-sshd",
      "-f",
      HOST_KEY_FILE,
    ]);
    if (result.exitCode !== 0) {
      throw new Error(`生成主机密钥失败，请确认已安装 ssh-keygen：${result.stderr.toString()}`);
    }
  }
  return Bun.file(HOST_KEY_FILE).text();
}

type ShellProcess = ReturnType<typeof Bun.spawn>;

function handleSession(session: Session): void {
  let proc: ShellProcess | null = null;
  let cols = 80;
  let rows = 24;

  const shutdown = () => {
    if (!proc) {
      return;
    }
    proc.terminal?.close();
    proc.kill(9);
    proc = null;
  };

  session.on("pty", (accept, _reject, info: PseudoTtyInfo) => {
    cols = info.cols || 80;
    rows = info.rows || 24;
    accept();
  });

  session.on("window-change", (_accept, _reject, info: WindowChangeInfo) => {
    cols = info.cols || cols;
    rows = info.rows || rows;
    proc?.terminal?.resize(cols, rows);
  });

  session.on("shell", (accept, _reject) => {
    const stream = accept();
    proc = Bun.spawn([SHELL, "-l"], {
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
      env: SHELL_ENV,
      terminal: {
        cols,
        rows,
        data: (_terminal, data) => stream.write(data),
        exit: () => stream.close(),
      },
    });
    stream.on("data", (data: Buffer) => proc?.terminal?.write(data));
    stream.on("close", shutdown);
  });

  session.on("exec", (accept, _reject, info: ExecInfo) => {
    const stream = accept();
    const child = Bun.spawn([SHELL, "-lc", info.command], {
      stdout: "pipe",
      stderr: "pipe",
      env: SHELL_ENV,
    });
    void pipeAll(child.stdout, stream);
    void pipeAll(child.stderr, stream.stderr);
    void child.exited.then((code) => {
      stream.exit(code);
      stream.end();
    });
  });

  // 和 sshd 的 `Subsystem sftp` 一样：把通道的输入输出接到 sftp-server 的 stdio 上。
  // 用 subsystem 事件而不是 sftp 事件：后者的 accept() 返回的是 ssh2 自己的 SFTP 协议对象，
  // 拿不到原始字节流；subsystem 给的是普通通道。
  session.on("subsystem", (accept, reject, info: SubsystemInfo) => {
    if (info.name !== "sftp") {
      reject();
      return;
    }
    if (!sftpServer) {
      console.error(
        "[fake-sshd] 收到 sftp 请求，但找不到 sftp-server；请安装 openssh-sftp-server，或用 FAKE_SSHD_SFTP_SERVER 指定路径。",
      );
      reject();
      return;
    }
    const stream = accept();
    const child = Bun.spawn([sftpServer], {
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
      env: SHELL_ENV,
    });
    const shutdown = () => {
      child.kill(9);
    };
    stream.on("data", (data: Buffer) => {
      // 子进程已经退出时写入会抛错，忽略即可。
      try {
        void child.stdin.write(data);
      } catch {
        // 子进程已结束
      }
    });
    stream.on("error", shutdown);
    stream.on("close", shutdown);
    void pipeAll(child.stdout, stream);
    void pipeAll(child.stderr, stream.stderr);
    void child.exited.then((code) => {
      stream.exit(code);
      stream.end();
    });
  });

  session.on("signal", (accept, _reject, info) => {
    proc?.kill(SIGNALS[info.name] ?? "SIGTERM");
    accept();
  });

  session.on("close", shutdown);
}

async function pipeAll(
  source: ReadableStream<Uint8Array>,
  target: NodeJS.WritableStream,
): Promise<void> {
  for await (const chunk of source) {
    target.write(chunk);
  }
}

const hostKey = await loadHostKey();
const server = new Server({ hostKeys: [hostKey] }, (client) => {
  client.on("authentication", (ctx: AuthContext) => {
    if (ctx.method === "password" && ctx.password.length > 0) {
      ctx.accept();
    } else if (ctx.method === "publickey") {
      ctx.accept();
    } else {
      ctx.reject(["password", "publickey"]);
    }
  });

  client.on("ready", () => {
    client.on("session", (accept, _reject) => handleSession(accept()));
  });

  client.on("error", (error) => {
    console.error("[fake-sshd] 连接出错：", error.message);
  });
});

server.listen(PORT, HOST, () => {
  console.log(`[fake-sshd] 假主机已启动：${HOST}:${PORT}（shell: ${SHELL} -l）`);
  console.log("[fake-sshd] 任意用户名 + 任意非空密码即可登录。Ctrl+C 退出。");
  console.log(
    sftpServer
      ? `[fake-sshd] sftp 子系统：${sftpServer}`
      : "[fake-sshd] 未找到 sftp-server，sftp 不可用（可用 FAKE_SSHD_SFTP_SERVER 指定路径）",
  );
});
