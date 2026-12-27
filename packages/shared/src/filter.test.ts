import { describe, expect, test } from "bun:test";
import { collectTags, EMPTY_FILTER, filterTerminals, type TerminalFilter } from "./filter";
import { DAY_MS } from "./rotation";

// 固定「现在」，用相对天数造出各种到期状态。
const NOW = new Date("2026-12-27T08:00:00.000Z");
const inDays = (days: number) => new Date(NOW.getTime() + days * DAY_MS).toISOString();

const terminals = [
  {
    id: "t1",
    name: "订单库",
    address: "10.0.0.11",
    username: "deploy",
    tags: [
      { id: "prod", name: "生产" },
      { id: "db", name: "数据库" },
    ],
    // 早已过期
    credentialExpiresAt: inDays(-10),
  },
  {
    id: "t2",
    name: "网关",
    address: "10.0.0.12",
    username: "ops",
    tags: [{ id: "prod", name: "生产" }],
    // 提醒期内
    credentialExpiresAt: inDays(12),
  },
  {
    id: "t3",
    name: "测试机",
    address: "192.168.1.5",
    username: "dev",
    tags: [{ id: "test", name: "测试" }],
    // 还早
    credentialExpiresAt: inDays(200),
  },
  {
    id: "t4",
    name: "无标签",
    address: "10.0.0.99",
    username: "root",
    tags: [],
    // 不跟踪有效期
    credentialExpiresAt: null,
  },
];

function run(filter: Partial<TerminalFilter>) {
  return filterTerminals(terminals, { ...EMPTY_FILTER, ...filter }, NOW).map((item) => item.id);
}

describe("filterTerminals", () => {
  test("空条件返回全部", () => {
    expect(run({})).toEqual(["t1", "t2", "t3", "t4"]);
  });

  test("单选标签", () => {
    expect(run({ tagIds: ["prod"] })).toEqual(["t1", "t2"]);
    expect(run({ tagIds: ["test"] })).toEqual(["t3"]);
  });

  test("多选标签默认满足任一", () => {
    expect(run({ tagIds: ["db", "test"] })).toEqual(["t1", "t3"]);
  });

  test("切换为满足全部", () => {
    expect(run({ tagIds: ["prod", "db"], tagsMode: "all" })).toEqual(["t1"]);
    expect(run({ tagIds: ["prod", "test"], tagsMode: "all" })).toEqual([]);
  });

  test("选了已被移除的标签时按无命中处理", () => {
    expect(run({ tagIds: ["gone"] })).toEqual([]);
    expect(run({ tagIds: ["prod", "gone"], tagsMode: "all" })).toEqual([]);
  });

  test("关键字匹配名称、地址、用户名和标签名，忽略大小写", () => {
    expect(run({ keyword: "订单" })).toEqual(["t1"]);
    expect(run({ keyword: "10.0.0.1" })).toEqual(["t1", "t2"]);
    expect(run({ keyword: "OPS" })).toEqual(["t2"]);
    expect(run({ keyword: "数据库" })).toEqual(["t1"]);
  });

  test("关键字与标签同时生效", () => {
    expect(run({ tagIds: ["prod"], keyword: "网关" })).toEqual(["t2"]);
    expect(run({ tagIds: ["prod"], keyword: "测试机" })).toEqual([]);
  });

  test("按凭据到期状态筛选", () => {
    expect(run({ credential: "all" })).toEqual(["t1", "t2", "t3", "t4"]);
    expect(run({ credential: "expired" })).toEqual(["t1"]);
    expect(run({ credential: "expiring" })).toEqual(["t2"]);
    expect(run({ credential: "due" })).toEqual(["t1", "t2"]);
  });

  test("凭据状态与关键字同时生效", () => {
    expect(run({ credential: "due", keyword: "网关" })).toEqual(["t2"]);
    expect(run({ credential: "expiring", keyword: "订单" })).toEqual([]);
  });
});

describe("collectTags", () => {
  test("去重并按名称排序", () => {
    // 按中文排序规则（ICU 拼音序）排列，而不是码点序。
    const tags = collectTags(terminals);
    expect(tags.map((tag) => tag.name)).toEqual(["测试", "生产", "数据库"]);
  });

  test("空列表", () => {
    expect(collectTags([])).toEqual([]);
  });
});
