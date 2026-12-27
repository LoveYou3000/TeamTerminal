/**
 * 凭据轮换：终端的密码或私钥的有效期、到期状态和提醒文案。
 * server 用它算到期时间，client 和 admin 用同一套逻辑判断状态、生成文案。
 */

export const DAY_MS = 86_400_000;

/** 到期前多少天开始提醒。 */
export const ROTATION_REMINDER_DAYS = 30;

/** 有效期天数的取值范围。 */
export const ROTATION_PERIOD_MIN_DAYS = 1;
export const ROTATION_PERIOD_MAX_DAYS = 3650;

/** 表单里的快捷选项。 */
export const ROTATION_PERIOD_PRESETS = [30, 90, 180, 365] as const;

export type CredentialStatus = "none" | "ok" | "expiring" | "expired";

export interface CredentialStatusInfo {
  status: CredentialStatus;
  /** 提醒文案，如「已过期 3 天」「12 天后到期」；不需要提醒时为 null。 */
  text: string | null;
  /** 距离到期的天数（向上取整）；已过期或没有有效期时为 null。 */
  daysLeft: number | null;
}

/** 从一次设置或更换凭据的时间算出到期时间；没有有效期时为 null。 */
export function credentialExpiresAt(rotatedAt: string, periodDays: number | null): string | null {
  if (periodDays === null) {
    return null;
  }
  return new Date(Date.parse(rotatedAt) + periodDays * DAY_MS).toISOString();
}

/**
 * 到期状态。expiring：还没到期，但已经进入提醒期。
 * 按时间点比较而不是按天数，刚到期的那一刻就算过期。
 */
export function credentialStatusInfo(
  expiresAt: string | null,
  now: Date = new Date(),
): CredentialStatusInfo {
  if (!expiresAt) {
    return { status: "none", text: null, daysLeft: null };
  }
  const expires = Date.parse(expiresAt);
  const current = now.getTime();
  if (expires <= current) {
    const overdue = Math.floor((current - expires) / DAY_MS);
    return {
      status: "expired",
      text: overdue > 0 ? `已过期 ${overdue} 天` : "已过期",
      daysLeft: null,
    };
  }
  const left = Math.ceil((expires - current) / DAY_MS);
  if (expires <= current + ROTATION_REMINDER_DAYS * DAY_MS) {
    return { status: "expiring", text: `${left} 天后到期`, daysLeft: left };
  }
  return { status: "ok", text: null, daysLeft: left };
}

export function credentialStatus(
  expiresAt: string | null,
  now: Date = new Date(),
): CredentialStatus {
  return credentialStatusInfo(expiresAt, now).status;
}
