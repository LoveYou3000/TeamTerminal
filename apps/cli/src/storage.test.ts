import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  appendHistory,
  clearSession,
  loadHistory,
  loadKnownHosts,
  loadSession,
  MAX_HISTORY,
  resolvePaths,
  saveKnownHost,
  saveSession,
} from "./storage";

function tempPaths() {
  const dir = mkdtempSync(join(tmpdir(), "tt-cli-test-"));
  return resolvePaths({ TT_CONFIG_DIR: dir }, "/home/tester", "linux");
}

const isUnix = process.platform !== "win32";
const mode = (path: string) => statSync(path).mode & 0o777;

describe("resolvePaths", () => {
  test("TT_CONFIG_DIR 优先", () => {
    const paths = resolvePaths({ TT_CONFIG_DIR: "/tmp/tt-cli" }, "/home/tester", "linux");
    expect(paths).toEqual({
      dir: "/tmp/tt-cli",
      configFile: "/tmp/tt-cli/config.json",
      knownHostsFile: "/tmp/tt-cli/known_hosts.json",
      historyFile: "/tmp/tt-cli/history",
    });
  });

  test("各平台默认目录", () => {
    expect(resolvePaths({}, "/home/tester", "linux").dir).toBe(
      "/home/tester/.config/team-terminal",
    );
    expect(resolvePaths({ XDG_CONFIG_HOME: "/xdg" }, "/home/tester", "linux").dir).toBe(
      "/xdg/team-terminal",
    );
    expect(resolvePaths({}, "/Users/tester", "darwin").dir).toBe(
      "/Users/tester/Library/Application Support/team-terminal",
    );
    // 分隔符跟着运行平台走，所以期望值也用 join 拼
    const appdata = "C:\\Users\\tester\\AppData\\Roaming";
    expect(resolvePaths({ APPDATA: appdata }, "C:\\Users\\tester", "win32").dir).toBe(
      join(appdata, "team-terminal"),
    );
  });
});

describe("登录态", () => {
  test("没有文件时返回 null", () => {
    expect(loadSession(tempPaths())).toBeNull();
  });

  test("保存后再读取，内容一致，权限 0600", () => {
    const paths = tempPaths();
    const session = {
      token: "secret-token",
      serverUrl: "https://tt.example.com",
      username: "zhang",
      displayName: "张三",
    };
    saveSession(paths, session);
    expect(loadSession(paths)).toEqual(session);
    if (isUnix) {
      expect(mode(paths.configFile)).toBe(0o600);
    }
  });

  test("文件已存在且权限过宽时，再次保存会收紧", () => {
    const paths = tempPaths();
    writeFileSync(paths.configFile, "{}", { mode: 0o644 });
    saveSession(paths, { token: "t", serverUrl: "", username: "", displayName: "" });
    if (isUnix) {
      expect(mode(paths.configFile)).toBe(0o600);
    }
  });

  test("文件损坏或缺 token 时返回 null", () => {
    const paths = tempPaths();
    writeFileSync(paths.configFile, "{not json");
    expect(loadSession(paths)).toBeNull();
    writeFileSync(paths.configFile, JSON.stringify({ username: "zhang" }));
    expect(loadSession(paths)).toBeNull();
  });

  test("清除后文件消失，再清除也不报错", () => {
    const paths = tempPaths();
    saveSession(paths, { token: "t", serverUrl: "", username: "", displayName: "" });
    clearSession(paths);
    expect(existsSync(paths.configFile)).toBe(false);
    clearSession(paths);
    expect(loadSession(paths)).toBeNull();
  });
});

describe("主机指纹", () => {
  test("没有文件时是空表；保存后能读回，权限 0600", () => {
    const paths = tempPaths();
    expect(loadKnownHosts(paths.knownHostsFile)).toEqual({});
    saveKnownHost(paths.knownHostsFile, "10.0.0.1:22", {
      keyType: "ssh-ed25519",
      fingerprint: "SHA256:abc",
    });
    saveKnownHost(paths.knownHostsFile, "10.0.0.2:2222", {
      keyType: "rsa-sha2-512",
      fingerprint: "SHA256:def",
    });
    expect(loadKnownHosts(paths.knownHostsFile)).toEqual({
      "10.0.0.1:22": { keyType: "ssh-ed25519", fingerprint: "SHA256:abc" },
      "10.0.0.2:2222": { keyType: "rsa-sha2-512", fingerprint: "SHA256:def" },
    });
    if (isUnix) {
      expect(mode(paths.knownHostsFile)).toBe(0o600);
    }
  });

  test("同一主机再保存时覆盖", () => {
    const paths = tempPaths();
    saveKnownHost(paths.knownHostsFile, "h:22", { keyType: "a", fingerprint: "SHA256:1" });
    saveKnownHost(paths.knownHostsFile, "h:22", { keyType: "a", fingerprint: "SHA256:2" });
    expect(loadKnownHosts(paths.knownHostsFile)["h:22"]?.fingerprint).toBe("SHA256:2");
  });

  test("格式不对的条目被忽略", () => {
    const paths = tempPaths();
    writeFileSync(
      paths.knownHostsFile,
      JSON.stringify({
        good: { keyType: "a", fingerprint: "f" },
        bad: "nope",
        worse: { keyType: 1 },
      }),
    );
    expect(loadKnownHosts(paths.knownHostsFile)).toEqual({
      good: { keyType: "a", fingerprint: "f" },
    });
  });
});

describe("历史", () => {
  test("追加、读取，空行和连续重复的行不记", () => {
    const paths = tempPaths();
    expect(loadHistory(paths.historyFile)).toEqual([]);
    appendHistory(paths.historyFile, "list");
    appendHistory(paths.historyFile, "list");
    appendHistory(paths.historyFile, "   ");
    appendHistory(paths.historyFile, "connect web-1");
    expect(loadHistory(paths.historyFile)).toEqual(["list", "connect web-1"]);
  });

  test("超过上限时丢掉最旧的", () => {
    const paths = tempPaths();
    const lines = Array.from({ length: MAX_HISTORY }, (_, index) => `cmd-${index}`);
    writeFileSync(paths.historyFile, `${lines.join("\n")}\n`);
    appendHistory(paths.historyFile, "newest");
    const history = loadHistory(paths.historyFile);
    expect(history).toHaveLength(MAX_HISTORY);
    expect(history[0]).toBe("cmd-1");
    expect(history[history.length - 1]).toBe("newest");
  });
});
