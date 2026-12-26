import { readTextIfPresent, writePrivateFile } from "../config";

const IV_LENGTH = 12;

function toBase64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64url");
}

function fromBase64Url(text: string): Uint8Array {
  return new Uint8Array(Buffer.from(text, "base64url"));
}

/**
 * 终端凭据的对称加密：AES-256-GCM，密钥由主密钥经 HKDF-SHA256 派生。
 * 存储格式：v1.<iv>.<密文>（base64url）。
 */
export class CredentialCipher {
  private constructor(private readonly key: CryptoKey) {}

  static async fromSecret(secret: Uint8Array): Promise<CredentialCipher> {
    const baseKey = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveKey"]);
    const key = await crypto.subtle.deriveKey(
      {
        name: "HKDF",
        hash: "SHA-256",
        salt: new TextEncoder().encode("teamterminal"),
        info: new TextEncoder().encode("terminal-credential"),
      },
      baseKey,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"],
    );
    return new CredentialCipher(key);
  }

  async encrypt(plain: string): Promise<string> {
    const iv = crypto.getRandomValues(new Uint8Array(IV_LENGTH));
    const cipherText = new Uint8Array(
      await crypto.subtle.encrypt(
        { name: "AES-GCM", iv },
        this.key,
        new TextEncoder().encode(plain),
      ),
    );
    return `v1.${toBase64Url(iv)}.${toBase64Url(cipherText)}`;
  }

  async decrypt(payload: string): Promise<string> {
    const [version, ivPart, dataPart] = payload.split(".");
    if (version !== "v1" || !ivPart || !dataPart) {
      throw new Error("无法识别的凭据格式");
    }
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: fromBase64Url(ivPart) },
      this.key,
      fromBase64Url(dataPart),
    );
    return new TextDecoder().decode(plain);
  }
}

export interface CipherSetup {
  cipher: CredentialCipher;
  /** true 表示主密钥是这次自动生成的（只在开发时允许）。 */
  generated: boolean;
}

/**
 * 解析主密钥并创建加密器。
 * 优先级：TT_SECRET_KEY 环境变量 → 数据目录下的 secret.key → 自动生成并保存。
 * 丢失主密钥就无法解密已保存的终端凭据，只能重新录入。
 */
export async function createCipher(config: {
  secretKeyEnv: string | null;
  secretKeyFile: string;
}): Promise<CipherSetup> {
  if (config.secretKeyEnv) {
    return {
      cipher: await CredentialCipher.fromSecret(new TextEncoder().encode(config.secretKeyEnv)),
      generated: false,
    };
  }

  const existing = readTextIfPresent(config.secretKeyFile);
  if (existing?.trim()) {
    const bytes = Buffer.from(existing.trim(), "hex");
    if (bytes.length < 32) {
      throw new Error(`${config.secretKeyFile} 的内容不是有效的密钥，请删除该文件后重试`);
    }
    return { cipher: await CredentialCipher.fromSecret(new Uint8Array(bytes)), generated: false };
  }

  const bytes = crypto.getRandomValues(new Uint8Array(32));
  writePrivateFile(config.secretKeyFile, `${Buffer.from(bytes).toString("hex")}\n`);
  return { cipher: await CredentialCipher.fromSecret(bytes), generated: true };
}
