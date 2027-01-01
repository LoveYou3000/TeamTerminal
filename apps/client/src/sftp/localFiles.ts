/**
 * 选本地文件：Tauri 环境用系统对话框（@tauri-apps/plugin-dialog）；浏览器调试模式下不可用。
 *
 * 选中后的路径交给 Rust 侧读写，前端不碰文件内容。
 */

import { isTauriRuntime } from "@tt/shared";

const UNSUPPORTED = "选择本地文件仅桌面端支持";

async function loadDialog(): Promise<typeof import("@tauri-apps/plugin-dialog")> {
  if (!isTauriRuntime()) {
    throw new Error(UNSUPPORTED);
  }
  return import("@tauri-apps/plugin-dialog");
}

/** 下载单个文件的保存位置；取消返回 null。系统对话框自己会问要不要覆盖。 */
export async function pickSavePath(defaultName: string): Promise<string | null> {
  const { save } = await loadDialog();
  const picked = await save({ title: "保存到", defaultPath: defaultName });
  return typeof picked === "string" ? picked : null;
}

/** 多个文件下载到哪个文件夹；取消返回 null。 */
export async function pickDirectory(title: string): Promise<string | null> {
  const { open } = await loadDialog();
  const picked = await open({ title, directory: true, multiple: false });
  return typeof picked === "string" ? picked : null;
}

/** 选择要上传的文件，可多选；取消返回空数组。 */
export async function pickUploadFiles(): Promise<string[]> {
  const { open } = await loadDialog();
  const picked = await open({ title: "选择要上传的文件", multiple: true, directory: false });
  if (Array.isArray(picked)) {
    return picked;
  }
  return typeof picked === "string" ? [picked] : [];
}
