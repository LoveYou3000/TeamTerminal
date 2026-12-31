/**
 * 解析 dotenv 文本（`.env.*` 文件）。
 *
 * 支持 `KEY=value`、`export KEY=value`、`#` 注释和引号包裹的值；不做转义和变量展开。
 * 客户端用它读 `.env.*` 里的服务器地址，打包脚本要读同一份文件，所以放在共享包里。
 */
export function parseDotenv(text: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }
    const eq = line.indexOf("=");
    if (eq < 1) {
      continue;
    }
    const key = line
      .slice(0, eq)
      .trim()
      .replace(/^export\s+/, "");
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
      continue;
    }
    result[key] = parseValue(line.slice(eq + 1).trim());
  }
  return result;
}

function parseValue(raw: string): string {
  const quote = raw[0];
  if (quote === '"' || quote === "'") {
    const end = raw.indexOf(quote, 1);
    // 引号没闭合时按原文返回，交给后面的校验报错
    if (end > 0) {
      return raw.slice(1, end);
    }
  }
  // 没加引号时，` #` 之后是注释
  return (raw.split(/ #/)[0] ?? "").trim();
}
