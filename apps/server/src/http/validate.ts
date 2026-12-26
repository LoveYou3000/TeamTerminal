import { collectZodIssues } from "@tt/shared";
import type { Context } from "hono";
import type { ZodType } from "zod";
import { HttpError } from "./errors";

/** 解析 JSON 请求体，失败时抛 400，第一条错误作为 message。 */
export async function parseBody<T>(schema: ZodType<T>, c: Context): Promise<T> {
  let json: unknown;
  try {
    json = await c.req.json();
  } catch {
    throw new HttpError(400, "INVALID_JSON", "请求体不是合法的 JSON");
  }
  return parseWith(schema, json);
}

/** 解析查询参数（都是字符串），失败时抛 400。 */
export function parseQuery<T>(schema: ZodType<T>, c: Context): T {
  return parseWith(schema, c.req.query());
}

function parseWith<T>(schema: ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (result.success) {
    return result.data;
  }
  const issues = collectZodIssues(result.error);
  throw new HttpError(400, "VALIDATION_ERROR", issues[0] ?? "参数校验失败", { issues });
}
