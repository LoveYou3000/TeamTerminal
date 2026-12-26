import { sql } from "drizzle-orm";
import type { DrizzleDb } from "../db/client";
import { users } from "../db/schema";
import { newId, nowIso } from "../version";
import { hashPassword } from "./auth";

const PASSWORD_ALPHABET = "abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export interface BootstrapResult {
  created: boolean;
  username: string;
  /** 仅在自动生成时返回明文，调用方负责打印一次。 */
  generatedPassword: string | null;
}

function generatePassword(length = 16): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  let text = "";
  for (const byte of bytes) {
    text += PASSWORD_ALPHABET[byte % PASSWORD_ALPHABET.length];
  }
  return text;
}

/** 库里一个用户都没有时，创建初始的平台管理员。 */
export async function bootstrapAdmin(
  db: DrizzleDb,
  options: { username: string; password: string | null },
): Promise<BootstrapResult> {
  const count = db.select({ count: sql<number>`count(*)` }).from(users).get()?.count ?? 0;
  if (count > 0) {
    return { created: false, username: options.username, generatedPassword: null };
  }

  const password = options.password ?? generatePassword();
  const now = nowIso();
  db.insert(users)
    .values({
      id: newId(),
      username: options.username,
      passwordHash: await hashPassword(password),
      displayName: "平台管理员",
      isPlatformAdmin: true,
      disabled: false,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  return {
    created: true,
    username: options.username,
    generatedPassword: options.password ? null : password,
  };
}
