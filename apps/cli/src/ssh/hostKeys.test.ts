import { describe, expect, test } from "bun:test";
import { classifyHostKey, describeHostKey, hostKeyKey } from "./hostKeys";

/** 与 Rust 侧测试相同的公钥（ssh.rs 的 KEY_A / KEY_B），指纹用 ssh-keygen -lf 算出来。 */
const KEY_A = "AAAAC3NzaC1lZDI1NTE5AAAAIOPtH1pUleFyXHfUJvqFW/WU3bk7GjuwQH1wiQ1L8EqP";
const KEY_B = "AAAAC3NzaC1lZDI1NTE5AAAAIHgSPwNilMJYod/zWTc7JBxzrILXtWLwoVDmbc+CtKGL";
const FINGERPRINT_A = "SHA256:ngkrO6+lgc5eXCSMe0ZhbkF1YS8c9zFReRFPDoBHCU0";
const FINGERPRINT_B = "SHA256:DoFPTwGgf6AaUIco7GTUGRX8QXoBK6FCI7/h/CXxHH8";

describe("describeHostKey", () => {
  test("算法名和指纹与 ssh-keygen -lf 一致", () => {
    expect(describeHostKey(Buffer.from(KEY_A, "base64"))).toEqual({
      keyType: "ssh-ed25519",
      fingerprint: FINGERPRINT_A,
    });
    expect(describeHostKey(Buffer.from(KEY_B, "base64")).fingerprint).toBe(FINGERPRINT_B);
  });

  test("接受带偏移的 Uint8Array 视图", () => {
    const padded = Buffer.concat([Buffer.from([1, 2]), Buffer.from(KEY_A, "base64")]);
    expect(describeHostKey(padded.subarray(2)).fingerprint).toBe(FINGERPRINT_A);
  });

  test("格式不对时抛错", () => {
    expect(() => describeHostKey(Buffer.alloc(0))).toThrow("格式不正确");
    expect(() => describeHostKey(Buffer.from([0, 0, 0, 99, 1]))).toThrow("格式不正确");
  });
});

describe("classifyHostKey", () => {
  const current = { keyType: "ssh-ed25519", fingerprint: FINGERPRINT_A };

  test("没记录过 → unknown", () => {
    expect(classifyHostKey(undefined, current)).toBe("unknown");
  });

  test("指纹一致 → trusted", () => {
    expect(classifyHostKey({ keyType: "ssh-ed25519", fingerprint: FINGERPRINT_A }, current)).toBe(
      "trusted",
    );
  });

  test("指纹不一致 → mismatch", () => {
    expect(classifyHostKey({ keyType: "ssh-ed25519", fingerprint: FINGERPRINT_B }, current)).toBe(
      "mismatch",
    );
  });
});

test("hostKeyKey 的格式与桌面端一致", () => {
  expect(hostKeyKey("10.0.0.1", 22)).toBe("10.0.0.1:22");
});
