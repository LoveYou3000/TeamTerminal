/**
 * 文件面板开着还是关着：跨终端标签、跨路由记住，并写进 localStorage 下次启动沿用。
 * 不放进 React 组件里，是因为终端页切换标签、回到列表再进来都会重新挂载。
 */

import { useSyncExternalStore } from "react";

const STORAGE_KEY = "tt:sftp-panel";

function readStored(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

let open = readStored();
const listeners = new Set<() => void>();

export function getSftpPanelOpen(): boolean {
  return open;
}

export function setSftpPanelOpen(value: boolean): void {
  if (open === value) {
    return;
  }
  open = value;
  try {
    localStorage.setItem(STORAGE_KEY, value ? "1" : "0");
  } catch {
    // 存不下就算了，只影响下次启动
  }
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useSftpPanelOpen(): [boolean, (value: boolean) => void] {
  const value = useSyncExternalStore(subscribe, getSftpPanelOpen, getSftpPanelOpen);
  return [value, setSftpPanelOpen];
}
