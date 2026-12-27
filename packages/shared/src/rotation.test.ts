import { describe, expect, test } from "bun:test";
import {
  credentialExpiresAt,
  credentialStatus,
  credentialStatusInfo,
  DAY_MS,
  ROTATION_REMINDER_DAYS,
} from "./rotation";

const NOW = new Date("2026-12-27T08:00:00.000Z");
const fromNow = (ms: number) => new Date(NOW.getTime() + ms).toISOString();

describe("credentialExpiresAt", () => {
  test("从设置或更换的时间按天数顺延", () => {
    expect(credentialExpiresAt("2026-12-27T08:00:00.000Z", 90)).toBe("2027-03-27T08:00:00.000Z");
  });

  test("没有有效期时为 null", () => {
    expect(credentialExpiresAt("2026-12-27T08:00:00.000Z", null)).toBeNull();
  });
});

describe("credentialStatus", () => {
  test("没有有效期表示不跟踪", () => {
    expect(credentialStatus(null, NOW)).toBe("none");
  });

  test("刚好到期就算过期", () => {
    expect(credentialStatus(NOW.toISOString(), NOW)).toBe("expired");
    expect(credentialStatus(fromNow(-1), NOW)).toBe("expired");
  });

  test("提醒期内算即将到期，边界包含最后一天", () => {
    expect(credentialStatus(fromNow(1), NOW)).toBe("expiring");
    expect(credentialStatus(fromNow(ROTATION_REMINDER_DAYS * DAY_MS), NOW)).toBe("expiring");
  });

  test("过了提醒期算正常", () => {
    expect(credentialStatus(fromNow(ROTATION_REMINDER_DAYS * DAY_MS + 1), NOW)).toBe("ok");
  });
});

describe("credentialStatusInfo", () => {
  test("已过期：不足一天只显示「已过期」，之后按整天向下取整", () => {
    expect(credentialStatusInfo(fromNow(-3 * 60 * 60 * 1000), NOW).text).toBe("已过期");
    expect(credentialStatusInfo(fromNow(-3.5 * DAY_MS), NOW).text).toBe("已过期 3 天");
  });

  test("即将到期：不足一天按一天算，之后向上取整", () => {
    expect(credentialStatusInfo(fromNow(3 * 60 * 60 * 1000), NOW).text).toBe("1 天后到期");
    expect(credentialStatusInfo(fromNow(11.5 * DAY_MS), NOW).text).toBe("12 天后到期");
  });

  test("不跟踪和还没到提醒期时没有文案", () => {
    expect(credentialStatusInfo(null, NOW)).toEqual({ status: "none", text: null, daysLeft: null });
    expect(credentialStatusInfo(fromNow(200 * DAY_MS), NOW)).toEqual({
      status: "ok",
      text: null,
      daysLeft: 200,
    });
  });

  test("daysLeft 是距到期的整天数，已过期为 null", () => {
    expect(credentialStatusInfo(fromNow(11.5 * DAY_MS), NOW).daysLeft).toBe(12);
    expect(credentialStatusInfo(fromNow(-3 * DAY_MS), NOW).daysLeft).toBeNull();
  });
});
