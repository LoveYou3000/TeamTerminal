/**
 * 主机指纹的 TOFU（首次连接时信任），规则与桌面端 Rust 侧一致（apps/client/src-tauri/src/ssh.rs）：
 * 已记录且一致 → 直连；不一致 → 拒绝（疑似中间人）；没见过 → 交给用户确认，同意后记录。
 */

import { createHash } from "node:crypto";
import type { KnownHostEntry } from "../storage";

export type HostKeyDecision = "trusted" | "mismatch" | "unknown";

/**
 * 从 ssh2 交给 hostVerifier 的公钥 blob 里算出算法名和 SHA256 指纹。
 * 指纹格式与 `ssh-keygen -lf`、桌面端一致：`SHA256:<base64，去掉填充>`。
 */
export function describeHostKey(key: Uint8Array): KnownHostEntry {
  const buffer = Buffer.from(key.buffer, key.byteOffset, key.byteLength);
  // SSH 公钥 blob 的开头是一个 string：4 字节长度 + 算法名
  const length = buffer.length >= 4 ? buffer.readUInt32BE(0) : 0;
  if (length <= 0 || 4 + length > buffer.length) {
    throw new Error("主机公钥格式不正确");
  }
  const keyType = buffer.subarray(4, 4 + length).toString("utf8");
  const hash = createHash("sha256").update(buffer).digest("base64").replace(/=+$/, "");
  return { keyType, fingerprint: `SHA256:${hash}` };
}

/** known_hosts.json 里的键。 */
export function hostKeyKey(address: string, port: number): string {
  return `${address}:${port}`;
}

/** 纯函数：比对已存储的记录与本次呈现的指纹。 */
export function classifyHostKey(
  stored: KnownHostEntry | undefined,
  current: KnownHostEntry,
): HostKeyDecision {
  if (!stored) {
    return "unknown";
  }
  return stored.fingerprint === current.fingerprint ? "trusted" : "mismatch";
}
