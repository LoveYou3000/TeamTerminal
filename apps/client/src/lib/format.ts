/** 小的格式化工具。 */

const pad = (value: number) => String(value).padStart(2, "0");

/** 把 ISO 时间格式化为本地可读时间。 */
export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return date.toLocaleString("zh-CN", { hour12: false });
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
