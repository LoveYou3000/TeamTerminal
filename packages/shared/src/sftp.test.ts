import { describe, expect, test } from "bun:test";
import {
  joinRemotePath,
  parentRemotePath,
  remoteBasename,
  splitRemotePath,
  validateRemoteName,
} from "./sftp";

describe("joinRemotePath", () => {
  test("拼接目录和名称", () => {
    expect(joinRemotePath("/home/ops", "a.txt")).toBe("/home/ops/a.txt");
  });

  test("目录末尾的斜杠不会产生双斜杠", () => {
    expect(joinRemotePath("/home/ops/", "a.txt")).toBe("/home/ops/a.txt");
  });

  test("根目录", () => {
    expect(joinRemotePath("/", "a.txt")).toBe("/a.txt");
  });

  test("名称两侧的斜杠会被去掉（拖进来的文件名不该带路径）", () => {
    expect(joinRemotePath("/home/ops", "/a.txt/")).toBe("/home/ops/a.txt");
  });

  test("空名称只返回目录本身", () => {
    expect(joinRemotePath("/home/ops", "")).toBe("/home/ops");
    expect(joinRemotePath("/", "")).toBe("/");
  });
});

describe("parentRemotePath", () => {
  test("去掉最后一段", () => {
    expect(parentRemotePath("/home/ops")).toBe("/home");
    expect(parentRemotePath("/home")).toBe("/");
  });

  test("根目录的上一级还是根目录", () => {
    expect(parentRemotePath("/")).toBe("/");
    expect(parentRemotePath("")).toBe("/");
  });

  test("末尾的斜杠不影响结果", () => {
    expect(parentRemotePath("/home/ops/")).toBe("/home");
  });
});

describe("remoteBasename", () => {
  test("取最后一段", () => {
    expect(remoteBasename("/home/ops/a.txt")).toBe("a.txt");
    expect(remoteBasename("/home/ops/")).toBe("ops");
  });

  test("根目录返回斜杠", () => {
    expect(remoteBasename("/")).toBe("/");
  });
});

describe("splitRemotePath", () => {
  test("根目录加每一级，带完整路径", () => {
    expect(splitRemotePath("/home/ops/logs")).toEqual([
      { name: "/", path: "/" },
      { name: "home", path: "/home" },
      { name: "ops", path: "/home/ops" },
      { name: "logs", path: "/home/ops/logs" },
    ]);
  });

  test("根目录只有一项；多余斜杠被忽略", () => {
    expect(splitRemotePath("/")).toEqual([{ name: "/", path: "/" }]);
    expect(splitRemotePath("//home//ops")).toEqual([
      { name: "/", path: "/" },
      { name: "home", path: "/home" },
      { name: "ops", path: "/home/ops" },
    ]);
  });
});

describe("validateRemoteName", () => {
  test("合法名称返回 null", () => {
    expect(validateRemoteName("a.txt")).toBeNull();
    expect(validateRemoteName("带 空格 的名字")).toBeNull();
    expect(validateRemoteName(".hidden")).toBeNull();
  });

  test("空名、. 、.. 和带斜杠的名称被拒绝", () => {
    expect(validateRemoteName("")).toBe("名称不能为空");
    expect(validateRemoteName("   ")).toBe("名称不能为空");
    expect(validateRemoteName(".")).toBe("名称不能是 . 或 ..");
    expect(validateRemoteName("..")).toBe("名称不能是 . 或 ..");
    expect(validateRemoteName("a/b")).toBe("名称不能包含 /");
    expect(validateRemoteName("a\0b")).toBe("名称不能包含控制字符");
  });
});
