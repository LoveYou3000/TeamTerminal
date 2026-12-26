import type { Context } from "hono";

/** 带有 HTTP 状态码和业务错误码的异常，会被统一转换成 `{ error: { code, message } }`。 */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

export function badRequest(message: string, code = "BAD_REQUEST"): HttpError {
  return new HttpError(400, code, message);
}

export function forbidden(message = "没有权限执行此操作"): HttpError {
  return new HttpError(403, "FORBIDDEN", message);
}

export function notFound(message = "资源不存在"): HttpError {
  return new HttpError(404, "NOT_FOUND", message);
}

export function errorHandler(error: Error, _c: Context): Response {
  // 状态码是运行时的数字，Hono 的 c.json 只接受字面量类型，所以直接构造 Response。
  if (error instanceof HttpError) {
    const body = {
      error: {
        code: error.code,
        message: error.message,
        ...(error.details === undefined ? {} : { details: error.details }),
      },
    };
    return new Response(JSON.stringify(body), {
      status: error.status,
      headers: { "Content-Type": "application/json" },
    });
  }
  console.error("[server] 未处理的错误：", error);
  return new Response(
    JSON.stringify({ error: { code: "INTERNAL_ERROR", message: "服务器内部错误" } }),
    {
      status: 500,
      headers: { "Content-Type": "application/json" },
    },
  );
}
