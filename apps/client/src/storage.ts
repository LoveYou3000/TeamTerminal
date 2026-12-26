/**
 * 登录令牌的本地存储：Tauri 环境走 Rust 命令，浏览器调试时回退到 localStorage。
 *
 * 服务器地址不在这里：它写在 apps/client/app.config.json，构建时就固定了。
 */

import { invoke } from "@tauri-apps/api/core";
import { isTauriRuntime, TAURI_COMMANDS } from "@tt/shared";

const TOKEN_KEY = "tt:token";

export async function loadToken(): Promise<string | null> {
  if (isTauriRuntime()) {
    const result = await invoke<{ token: string | null }>(TAURI_COMMANDS.loadToken);
    return result.token ?? null;
  }
  return localStorage.getItem(TOKEN_KEY);
}

export async function saveToken(token: string): Promise<void> {
  if (isTauriRuntime()) {
    await invoke(TAURI_COMMANDS.saveToken, { token });
    return;
  }
  localStorage.setItem(TOKEN_KEY, token);
}

export async function clearToken(): Promise<void> {
  if (isTauriRuntime()) {
    await invoke(TAURI_COMMANDS.clearToken);
    return;
  }
  localStorage.removeItem(TOKEN_KEY);
}
