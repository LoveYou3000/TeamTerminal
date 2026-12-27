import { credentialStatus } from "./rotation";
import type { CredentialStatusFilter, Tag } from "./types";

export type TagsMode = "any" | "all";

export interface TerminalFilter {
  /** 选中的标签 id，可多选。 */
  tagIds: string[];
  /** any：满足任一标签；all：必须满足全部标签。 */
  tagsMode: TagsMode;
  /** 匹配名称、地址、用户名、标签名。 */
  keyword: string;
  /** 按凭据到期状态筛选。 */
  credential: CredentialStatusFilter;
}

export const EMPTY_FILTER: TerminalFilter = {
  tagIds: [],
  tagsMode: "any",
  keyword: "",
  credential: "all",
};

interface Filterable {
  name: string;
  address: string;
  username: string;
  tags: Pick<Tag, "id" | "name">[];
  /** 到期时间；没有设置有效期的终端为 null。 */
  credentialExpiresAt: string | null;
}

/** now 一般不传；测试时用来固定「现在」。 */
export function filterTerminals<T extends Filterable>(
  terminals: readonly T[],
  filter: TerminalFilter,
  now: Date = new Date(),
): T[] {
  const keyword = filter.keyword.trim().toLowerCase();
  const tagIds = new Set(filter.tagIds);

  return terminals.filter((terminal) => {
    if (tagIds.size > 0) {
      const own = new Set(terminal.tags.map((tag) => tag.id));
      let hits = 0;
      for (const id of tagIds) {
        if (own.has(id)) {
          hits += 1;
        }
      }
      if (filter.tagsMode === "all" ? hits !== tagIds.size : hits === 0) {
        return false;
      }
    }

    if (filter.credential !== "all") {
      const status = credentialStatus(terminal.credentialExpiresAt, now);
      const hit =
        filter.credential === "due"
          ? status === "expired" || status === "expiring"
          : status === filter.credential;
      if (!hit) {
        return false;
      }
    }

    if (keyword) {
      const haystack = [terminal.name, terminal.address, terminal.username]
        .concat(terminal.tags.map((tag) => tag.name))
        .join("\n")
        .toLowerCase();
      if (!haystack.includes(keyword)) {
        return false;
      }
    }

    return true;
  });
}

/** 汇总一组终端上出现过的标签，按名称排序。 */
export function collectTags(terminals: readonly { tags: Tag[] }[]): Tag[] {
  const byId = new Map<string, Tag>();
  for (const terminal of terminals) {
    for (const tag of terminal.tags) {
      if (!byId.has(tag.id)) {
        byId.set(tag.id, tag);
      }
    }
  }
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name, "zh-Hans-CN"));
}
