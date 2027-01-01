import { describe, expect, spyOn, test } from "bun:test";
import { log } from "../src/log";

const LOG_MODULE = `${import.meta.dir}/../src/log.ts`;

/** 在指定时区里格式化一个时间点。Bun 只在启动时读 TZ，所以要开子进程。 */
function formatIn(zone: string, iso: string): string {
  const code = `import { formatTimestamp } from ${JSON.stringify(LOG_MODULE)}; console.log(formatTimestamp(new Date(${JSON.stringify(iso)})));`;
  const result = Bun.spawnSync({
    cmd: [process.execPath, "-e", code],
    env: { ...process.env, TZ: zone },
    stdout: "pipe",
    stderr: "pipe",
  });
  if (result.exitCode !== 0) {
    throw new Error(new TextDecoder().decode(result.stderr));
  }
  return new TextDecoder().decode(result.stdout).trim();
}

describe("formatTimestamp", () => {
  test("本地时间，带 UTC 偏移", () => {
    expect(formatIn("Asia/Shanghai", "2027-01-01T10:28:41.436Z")).toBe(
      "2027-01-01T18:28:41.436+08:00",
    );
    expect(formatIn("UTC", "2027-01-01T10:28:41.436Z")).toBe("2027-01-01T10:28:41.436+00:00");
  });

  test("夏令时和不是整小时的偏移", () => {
    expect(formatIn("America/New_York", "2027-07-01T10:28:41.436Z")).toBe(
      "2027-07-01T06:28:41.436-04:00",
    );
    expect(formatIn("America/New_York", "2027-01-01T10:28:41.436Z")).toBe(
      "2027-01-01T05:28:41.436-05:00",
    );
    expect(formatIn("Asia/Kolkata", "2027-01-01T10:28:41.436Z")).toBe(
      "2027-01-01T15:58:41.436+05:30",
    );
  });

  test("个位数补零", () => {
    expect(formatIn("UTC", "2027-02-03T04:05:06.007Z")).toBe("2027-02-03T04:05:06.007+00:00");
  });
});

test("log：[时间] 消息", () => {
  let printed = "";
  const output = spyOn(console, "log").mockImplementation((line: string) => {
    printed = line;
  });
  log("已启动");
  output.mockRestore();
  expect(printed).toMatch(/^\[\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}[+-]\d{2}:\d{2}\] 已启动$/);
});
