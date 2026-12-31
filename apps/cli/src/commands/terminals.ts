/** 终端相关命令：list / connect。 */

import { EMPTY_FILTER, filterTerminals, PERMISSION_LABELS } from "@tt/shared";
import type { CliContext, TerminalEntry } from "../context";
import { renderTable } from "../output/table";
import { connectTerminal, exitCodeFor } from "../ssh/connect";
import { CliError, type Command, UsageError } from "./types";

/** 拉取所有团队的终端，顺便刷新补全用的缓存。 */
export async function fetchAllTerminals(ctx: CliContext): Promise<TerminalEntry[]> {
  const { teams } = await ctx.api.listTeams();
  const perTeam = await Promise.all(
    teams.map(async (team) => ({ team, result: await ctx.api.listTerminals(team.id) })),
  );
  const entries = perTeam.flatMap(({ team, result }) =>
    result.terminals.map((terminal) => ({
      teamId: team.id,
      teamName: team.name,
      terminal,
    })),
  );
  ctx.terminals = entries;
  return entries;
}

/** 关键字匹配终端名称、地址、登录用户名、标签（与桌面端的搜索一致）和团队名称。 */
/**
 * 关键字匹配：按空白拆成多个词，每个词都要命中终端名称、地址、登录用户名、标签
 * （与桌面端的搜索一致）或团队名称，不区分大小写。
 */
export function matchesKeyword(entry: TerminalEntry, keyword: string): boolean {
  return keyword
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => matchesWord(entry, word));
}

function matchesWord(entry: TerminalEntry, word: string): boolean {
  const inTerminal =
    filterTerminals([entry.terminal], { ...EMPTY_FILTER, keyword: word }).length > 0;
  return inTerminal || entry.teamName.toLowerCase().includes(word.toLowerCase());
}

export interface ListArgs {
  keyword: string;
  json: boolean;
}

export function parseListArgs(args: string[]): ListArgs {
  const words: string[] = [];
  let json = false;
  for (const arg of args) {
    if (arg === "--json") {
      json = true;
    } else if (arg.startsWith("--")) {
      throw new UsageError(`list 不认识参数 ${arg}`);
    } else {
      words.push(arg);
    }
  }
  return { keyword: words.join(" ").trim(), json };
}

/** 列表里展示的短 id（UUID 的前 8 位）；connect 时写完整 id 或这几位都能匹配。 */
export function shortId(id: string): string {
  return id.slice(0, 8);
}

export function renderList(entries: TerminalEntry[]): string {
  return renderTable(
    ["团队", "ID", "名称", "地址", "用户", "标签", "权限"],
    entries.map(({ teamName, terminal }) => [
      teamName,
      shortId(terminal.id),
      terminal.name,
      `${terminal.address}:${terminal.port}`,
      terminal.username,
      terminal.tags.map((tag) => tag.name).join(", "),
      PERMISSION_LABELS[terminal.myPermission],
    ]),
  );
}

export type TerminalMatch =
  | { kind: "one"; entry: TerminalEntry }
  | { kind: "none" }
  | { kind: "ambiguous"; candidates: TerminalEntry[] };

function pick(matches: TerminalEntry[]): TerminalMatch {
  const only = matches.length === 1 ? matches[0] : undefined;
  if (only) {
    return { kind: "one", entry: only };
  }
  return matches.length === 0 ? { kind: "none" } : { kind: "ambiguous", candidates: matches };
}

/**
 * 按 id（完整或开头几位，唯一时）匹配 → 按「团队/名称」精确匹配 → 按名称精确匹配 → 名称包含。
 * 匹配到多个时交给调用方列出来，不会猜一个去连。
 */
export function resolveTerminal(entries: TerminalEntry[], target: string): TerminalMatch {
  const needle = target.trim();
  if (!needle) {
    return { kind: "none" };
  }
  const byId = entries.filter((entry) => entry.terminal.id === needle);
  if (byId.length > 0) {
    return pick(byId);
  }
  const slash = needle.indexOf("/");
  if (slash >= 0) {
    const team = needle.slice(0, slash).trim().toLowerCase();
    const name = needle
      .slice(slash + 1)
      .trim()
      .toLowerCase();
    return pick(
      entries.filter(
        (entry) =>
          entry.teamName.toLowerCase() === team && entry.terminal.name.toLowerCase() === name,
      ),
    );
  }
  const lower = needle.toLowerCase();
  const exact = entries.filter((entry) => entry.terminal.name.toLowerCase() === lower);
  if (exact.length > 0) {
    return pick(exact);
  }
  // 列表里只显示 id 的前几位，这里接受完整 id 或唯一的前缀
  const byIdPrefix = entries.filter((entry) => entry.terminal.id.toLowerCase().startsWith(lower));
  if (byIdPrefix.length > 0) {
    return pick(byIdPrefix);
  }
  return pick(entries.filter((entry) => entry.terminal.name.toLowerCase().includes(lower)));
}

export const listCommand: Command = {
  name: "list",
  aliases: ["ls"],
  usage: "[关键字] [--json]",
  description: "列出所有团队里可访问的终端，可用关键字筛选",
  details:
    "关键字匹配终端名称、地址、登录用户名、标签和团队名称。\n--json 按原样输出数据，便于脚本处理。",
  requiresLogin: true,
  async run(args, ctx) {
    const { keyword, json } = parseListArgs(args);
    const entries = await fetchAllTerminals(ctx);
    const matched = keyword ? entries.filter((entry) => matchesKeyword(entry, keyword)) : entries;
    if (json) {
      const items = matched.map(({ teamName, terminal }) => ({ ...terminal, teamName }));
      ctx.io.out(`${JSON.stringify(items, null, 2)}\n`);
      return 0;
    }
    if (matched.length === 0) {
      ctx.io.out(keyword ? `没有匹配「${keyword}」的终端\n` : "没有可访问的终端\n");
      return 0;
    }
    ctx.io.out(`${renderList(matched)}\n`);
    return 0;
  },
};

export const connectCommand: Command = {
  name: "connect",
  usage: "<名称|ID>",
  description: "连接终端；名称或 ID 在所有团队里唯一时可以只写一部分",
  details:
    "按 ID（完整 ID 或开头几位，见 list 的 ID 列）匹配 → 按「团队/名称」或名称精确匹配 → 名称包含。\n" +
    "匹配到多个时会列出来，请改用 list 里的 ID 指定。\n" +
    "连接后在新行开头输入 ~. 可以断开连接，~? 查看转义帮助。",
  requiresLogin: true,
  async run(args, ctx) {
    const [target, ...rest] = args;
    if (!target || rest.length > 0) {
      throw new UsageError("connect 后面只能跟一个终端（名称或 ID）");
    }
    if (!ctx.streams || !ctx.prompt) {
      throw new CliError("connect 需要在终端里运行");
    }
    const entries = await fetchAllTerminals(ctx);
    const match = resolveTerminal(entries, target);
    switch (match.kind) {
      case "none":
        ctx.io.err(`找不到终端「${target}」，用 list 查看可连接的终端\n`);
        return 1;
      case "ambiguous":
        ctx.io.err(`「${target}」匹配到多个终端，请用 list 里的 ID 指定：\n`);
        ctx.io.out(`${renderList(match.candidates)}\n`);
        return 1;
      case "one": {
        const { terminal } = match.entry;
        ctx.io.out(
          `正在连接 ${terminal.name}（${terminal.address}:${terminal.port}）…断开连接请在新行开头输入 ~.\n`,
        );
        const result = await connectTerminal(ctx, terminal, {
          prompt: ctx.prompt,
          stdin: ctx.streams.stdin,
          stdout: ctx.streams.stdout,
        });
        // 被我们拒绝的连接（指纹不符等）原因已经打印过，message 为空
        if (result.message) {
          (result.ok ? ctx.io.out : ctx.io.err)(`${result.message}\n`);
        }
        return exitCodeFor(result, result.ok ? 0 : 1);
      }
    }
  },
};
