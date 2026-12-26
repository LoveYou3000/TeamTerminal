/** 入口：配置无效时直接显示配置错误页；否则恢复本机令牌，再渲染应用。 */

import type { UserPublic } from "@tt/shared";
import { ApiError } from "@tt/shared";
import { createRoot } from "react-dom/client";
import "@xterm/xterm/css/xterm.css";
import { App } from "./App";
import { getApi, initSession } from "./api/session";
import { SERVER_CONFIG } from "./config";
import { clearToken, loadToken } from "./storage";
import "./styles.css";

async function bootstrap(): Promise<UserPublic | null> {
  // 配置无效时 App 会显示配置错误页，不需要发起任何请求。
  if (!SERVER_CONFIG.ok) {
    return null;
  }
  const token = await loadToken();
  initSession(token);
  if (!token) {
    return null;
  }
  try {
    return (await getApi().me()).user;
  } catch (error) {
    // 令牌失效：清掉后走登录流程；其他错误（如网络不通）也回到登录页重试。
    if (error instanceof ApiError && error.status === 401) {
      await clearToken();
      initSession(null);
    }
    return null;
  }
}

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("页面缺少 #root 节点");
}

const root = createRoot(rootElement);
void bootstrap().then((user) => {
  root.render(<App bootUser={user} />);
});
