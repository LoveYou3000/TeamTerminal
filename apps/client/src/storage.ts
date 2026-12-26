/**
 * 本地存储抽象：Tauri 环境走 Rust 命令，浏览器调试时回退到 localStorage。
 */

import { invoke } from "@tauri-apps/api/core";
import { isTauriRuntime, TAURI_COMMANDS } from "@tt/shared";

const SERVER_URL_KEY = "tt:serverUrl";
const TOKEN_KEY = "tt:token";

export async function getServerUrl(): Promise<string | null> {
  if (isTauriRuntime()) {
    const result = await invoke<{ url: string | null }>(TAURI_COMMANDS.getServerUrl);
    return result.url?.trim() ? result.url : null;
  }
  const url = localStorage.getItem(SERVER_URL_KEY);
  return url?.trim() ? url : null;
}

export async function setServerUrl(url: string): Promise<void> {
  if (isTauriRuntime()) {
    await invoke(TAURI_COMMANDS.setServerUrl, { url });
    return;
  }
  localStorage.setItem(SERVER_URL_KEY, url);
}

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
