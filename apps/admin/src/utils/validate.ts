import { collectZodIssues } from "@tt/shared";

/** 与 zod schema 的 safeParse 兼容的最小结构（admin 不直接依赖 zod 包）。 */
type SchemaLike<T> = {
  safeParse(value: unknown): { success: true; data: T } | { success: false; error: unknown };
};

export type ValidationResult<T> = { ok: true; data: T } | { ok: false; message: string };

/** 用 zod schema 校验表单值；通过返回解析后的数据，失败返回第一条错误文案。 */
export function validateWithSchema<T>(schema: SchemaLike<T>, value: unknown): ValidationResult<T> {
  const result = schema.safeParse(value);
  if (result.success) {
    return { ok: true, data: result.data };
  }
  const issues = collectZodIssues(result.error as Parameters<typeof collectZodIssues>[0]);
  return { ok: false, message: issues[0] ?? "输入不合法" };
}
