import { ApiError, createApiClient } from "@tt/shared";

type UnauthorizedHandler = () => void;

let unauthorizedHandler: UnauthorizedHandler | null = null;

/** 注册收到 401 时的处理（AuthProvider 挂载时调用）。 */
export function setUnauthorizedHandler(handler: UnauthorizedHandler | null): void {
  unauthorizedHandler = handler;
}

/** admin 与 server 同源部署，登录态走 cookie。 */
export const api = createApiClient({
  baseUrl: "",
  useCookies: true,
  onUnauthorized: () => unauthorizedHandler?.(),
});

/** 取接口错误的可展示文案（ApiError.message 已是中文）。 */
export function getErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    return error.message;
  }
  return error instanceof Error ? error.message : "请求失败，请稍后重试";
}
