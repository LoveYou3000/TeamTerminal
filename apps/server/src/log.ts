/**
 * server 的日志。时间用本地时区并带 UTC 偏移（如 2027-01-01T18:28:41.436+08:00）：
 * 人看着方便，同时仍是能被解析的 ISO 8601，不会和 UTC 混淆。时区取运行环境的设置，
 * 容器里通过 TZ 环境变量指定（见 scripts/deploy-server.ts）。
 */
const pad = (value: number, length = 2): string => String(value).padStart(length, "0");

/** 本地时间 + UTC 偏移的 ISO 8601 时间戳。 */
export function formatTimestamp(date: Date): string {
  const local = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`;
  const offsetMinutes = Math.abs(date.getTimezoneOffset());
  const sign = date.getTimezoneOffset() <= 0 ? "+" : "-";
  return `${local}${sign}${pad(Math.trunc(offsetMinutes / 60))}:${pad(offsetMinutes % 60)}`;
}

export function log(message: string): void {
  console.log(`[${formatTimestamp(new Date())}] ${message}`);
}
