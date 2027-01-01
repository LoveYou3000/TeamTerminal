/** 小的格式化工具。 */

const pad = (value: number) => String(value).padStart(2, "0");

/** 侧边栏徽标用的数字：超过 99 显示 99+。 */
export function formatCountBadge(count: number): string {
  return count > 99 ? "99+" : String(count);
}

/** 把 ISO 时间格式化为本地可读时间。 */
export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return date.toLocaleString("zh-CN", { hour12: false });
}

/** 只有日期（YYYY-MM-DD），用于到期日这类不关心具体时间的场合。 */
export function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** 紧凑的本地时间（MM-DD HH:mm），用于表格；不是今年的日期带上年份。 */
export function formatShortDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  const day = `${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  if (date.getFullYear() === new Date().getFullYear()) {
    return `${day} ${time}`;
  }
  return `${date.getFullYear()}-${day} ${time}`;
}

/** Unix 毫秒转 ISO，给上面几个格式化函数用。 */
export function formatShortDateTimeMs(ms: number): string {
  return formatShortDateTime(new Date(ms).toISOString());
}

/** 字节数：1024 进制，保留一位小数，整数时去掉小数（文件面板和传输进度用）。 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) {
    return "0 B";
  }
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  const text = index === 0 ? String(value) : value.toFixed(1).replace(/\.0$/, "");
  return `${text} ${units[index]}`;
}

/** 传输速度：字节 / 秒。 */
export function formatSpeed(bytesPerSecond: number): string {
  return `${formatBytes(bytesPerSecond)}/s`;
}
