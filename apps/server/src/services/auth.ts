import type { ClientKind } from "@tt/shared";

/** admin 后台的 cookie 会话时长。 */
export const WEB_SESSION_TTL_MS = 12 * 60 * 60 * 1000;
/** client 的令牌时长（滑动续期）。 */
export const CLIENT_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** lastSeenAt 的最少更新间隔，避免每个请求都写库。 */
const TOUCH_INTERVAL_MS = 5 * 60 * 1000;

/** 密码哈希：argon2id（Bun 默认）。 */
export async function hashPassword(password: string): Promise<string> {
  return Bun.password.hash(password);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return Bun.password.verify(password, hash);
}

let dummyHash: Promise<string> | null = null;

/** 用户不存在时也做一次哈希校验，避免通过响应时间判断用户名是否存在。 */
export async function burnPasswordCheck(password: string): Promise<void> {
  dummyHash ??= hashPassword("teamterminal-dummy-password");
  await verifyPassword(password, await dummyHash);
}

/** 生成登录令牌（32 字节随机数，base64url）。库里只保存它的哈希。 */
export function newToken(): string {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
}

export function hashToken(token: string): string {
  return new Bun.CryptoHasher("sha256").update(token).digest("hex");
}

export function sessionExpiresAt(issuedAt: Date, kind: ClientKind): Date {
  return new Date(issuedAt.getTime() + (kind === "web" ? WEB_SESSION_TTL_MS : CLIENT_TOKEN_TTL_MS));
}

export function isSessionExpired(expiresAt: string, now: Date): boolean {
  return expiresAt <= now.toISOString();
}

/** client 令牌滑动续期：上次使用距今超过间隔才更新。 */
export function shouldTouchSession(lastSeenAt: string, now: Date): boolean {
  return now.getTime() - Date.parse(lastSeenAt) >= TOUCH_INTERVAL_MS;
}
