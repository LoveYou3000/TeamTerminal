/** 入口：先完成启动探测（服务器地址 / 令牌 / me），再渲染应用。 */

import type { UserPublic } from "@tt/shared";
import { ApiError } from "@tt/shared";
import { createRoot } from "react-dom/client";
import "@xterm/xterm/css/xterm.css";
import { App } from "./App";
import { getApi, initSession } from "./api/session";
import { clearToken, getServerUrl, loadToken } from "./storage";
import "./styles.css";

interface BootResult {
  serverUrl: string | null;
  user: UserPublic | null;
}

async function bootstrap(): Promise<BootResult> {
  const serverUrl = await getServerUrl();
  let token: string | null = null;
  let user: UserPublic | null = null;

  if (serverUrl) {
    token = await loadToken();
    if (token) {
      initSession({ serverUrl, token });
      try {
        user = (await getApi().me()).user;
      } catch (error) {
        // 令牌失效：清掉后走登录流程；其他错误（如网络不通）也回到登录页重试。
        if (error instanceof ApiError && error.status === 401) {
          token = null;
          await clearToken();
        }
        user = null;
        initSession({ serverUrl, token });
      }
    } else {
      initSession({ serverUrl, token: null });
    }
  } else {
    initSession({ serverUrl: null, token: null });
  }

  return { serverUrl, user };
}

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("页面缺少 #root 节点");
}

const root = createRoot(rootElement);
void bootstrap().then((result) => {
  root.render(<App bootServerUrl={result.serverUrl} bootUser={result.user} />);
});
