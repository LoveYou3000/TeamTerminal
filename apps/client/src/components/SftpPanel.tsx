/**
 * 文件面板：终端页右侧的远端文件浏览器（SFTP）。
 *
 * 浏览目录、上传（选文件或拖进来）、下载、新建文件夹、重命名、删除，底部是传输列表。
 * 状态和传输都在 SftpSession 里（见 state/SftpContext.tsx），这里只渲染和转发操作，
 * 所以关掉面板、切到别的标签，传输都不会中断。
 *
 * 复用终端的 SSH 连接，终端没连上时面板不可用；浏览器调试模式不支持文件传输。
 */

import {
  ArrowUpOutlined,
  CloseOutlined,
  DeleteOutlined,
  DownloadOutlined,
  EditOutlined,
  FileOutlined,
  FolderAddOutlined,
  FolderOutlined,
  HomeOutlined,
  ReloadOutlined,
  UploadOutlined,
} from "@ant-design/icons";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import type { SftpEntry } from "@tt/shared";
import { isTauriRuntime, joinRemotePath } from "@tt/shared";
import type { MenuProps } from "antd";
import { Alert, App, Button, Checkbox, Dropdown, Empty, Space, Spin, Table, Tooltip } from "antd";
import type { ColumnType } from "antd/es/table";
import { type Key, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { formatBytes, formatShortDateTimeMs } from "../lib/format";
import { describeError, isExistsError, joinLocalPath, localBasename } from "../sftp";
import { pickDirectory, pickSavePath, pickUploadFiles } from "../sftp/localFiles";
import { visibleEntries } from "../sftp/SftpSession";
import { useConfirmOverwrite, useSftp } from "../state/SftpContext";
import { PromptModal } from "./PromptModal";
import { SftpTransfers } from "./SftpTransfers";

type Prompt = { kind: "mkdir" } | { kind: "rename"; entry: SftpEntry } | null;

/** Tauri 拖拽事件里的位置是物理像素，换成 CSS 像素再和元素矩形比。 */
function positionOver(element: HTMLElement, position: { x: number; y: number }): boolean {
  const rect = element.getBoundingClientRect();
  const ratio = window.devicePixelRatio || 1;
  const x = position.x / ratio;
  const y = position.y / ratio;
  return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
}

export function SftpPanel({ terminalId, onClose }: { terminalId: string; onClose: () => void }) {
  const [sftp, snapshot] = useSftp(terminalId);
  const { message, modal } = App.useApp();
  const confirmOverwrite = useConfirmOverwrite();
  const [prompt, setPrompt] = useState<Prompt>(null);
  const [selected, setSelected] = useState<Key[]>([]);
  const [dragging, setDragging] = useState(false);
  const [contextEntry, setContextEntry] = useState<SftpEntry | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const supported = isTauriRuntime();
  const ready = supported && snapshot.status === "ready" && snapshot.sessionId !== null;

  // 面板打开、终端连上（或重连）时自动打开 SFTP。
  useEffect(() => {
    if (supported && snapshot.status === "idle" && snapshot.sessionId) {
      void sftp.open();
    }
  }, [sftp, snapshot.status, snapshot.sessionId, supported]);

  // 换目录后之前的勾选没有意义了：在渲染期间跟着路径重置，不会多显示一帧旧勾选。
  const [selectionPath, setSelectionPath] = useState<string | null>(null);
  if (selectionPath !== snapshot.path) {
    setSelectionPath(snapshot.path);
    setSelected([]);
  }

  const entries = useMemo(() => visibleEntries(snapshot), [snapshot]);
  const selectedEntries = useMemo(
    () => snapshot.entries.filter((entry) => selected.includes(entry.path)),
    [snapshot.entries, selected],
  );

  /** 下载若干条目；文件夹跳过。单个弹保存对话框，多个选目标文件夹。 */
  async function handleDownload(list: SftpEntry[]): Promise<void> {
    const files = list.filter((entry) => !entry.isDir);
    if (list.length !== files.length) {
      message.info("暂不支持下载文件夹，已跳过");
    }
    if (files.length === 0) {
      return;
    }
    try {
      const [single] = files;
      if (files.length === 1 && single) {
        // 系统对话框自己会问要不要覆盖。
        const target = await pickSavePath(single.name);
        if (!target) {
          return;
        }
        await sftp.download(single, target, true);
        return;
      }
      const directory = await pickDirectory(`选择保存 ${files.length} 个文件的位置`);
      if (!directory) {
        return;
      }
      // 先按不覆盖下载，本地已有的收集起来问一次。
      const conflicts: SftpEntry[] = [];
      for (const entry of files) {
        const localPath = joinLocalPath(directory, entry.name);
        try {
          await sftp.download(entry, localPath, false);
        } catch (error) {
          if (isExistsError(error)) {
            conflicts.push(entry);
          } else {
            message.error(`${entry.name}：${describeError(error)}`);
          }
        }
      }
      if (
        conflicts.length > 0 &&
        (await confirmOverwrite(
          "download",
          conflicts.map((e) => e.name),
        ))
      ) {
        for (const entry of conflicts) {
          await sftp.download(entry, joinLocalPath(directory, entry.name), true);
        }
      }
    } catch (error) {
      message.error(describeError(error));
    }
  }

  /** 上传本地文件到当前目录；同名的先问一次要不要覆盖。 */
  async function handleUpload(paths: string[]): Promise<void> {
    if (paths.length === 0) {
      return;
    }
    const dir = snapshot.path ?? snapshot.home;
    if (!dir) {
      return;
    }
    try {
      const targets = paths.map((localPath) => {
        const name = localBasename(localPath);
        return { localPath, name, remotePath: joinRemotePath(dir, name) };
      });
      const existing = await Promise.all(
        targets.map((target) => sftp.exists(target.remotePath).catch(() => false)),
      );
      const conflicts = targets.filter((_, index) => existing[index]);
      const overwrite =
        conflicts.length === 0 ||
        (await confirmOverwrite(
          "upload",
          conflicts.map((target) => target.name),
        ));
      const chosen = overwrite ? targets : targets.filter((_, index) => !existing[index]);
      let skippedFolders = 0;
      for (const target of chosen) {
        try {
          await sftp.upload(target.localPath, target.remotePath, target.name);
        } catch (error) {
          if (describeError(error).includes("文件夹")) {
            skippedFolders += 1;
          } else {
            message.error(`${target.name}：${describeError(error)}`);
          }
        }
      }
      if (skippedFolders > 0) {
        message.info(`暂不支持上传文件夹，已跳过 ${skippedFolders} 个`);
      }
    } catch (error) {
      message.error(describeError(error));
    }
  }

  function handleRemove(entry: SftpEntry): void {
    modal.confirm({
      title: `删除${entry.isDir ? "目录" : "文件"}「${entry.name}」？`,
      content: entry.isDir ? "只能删除空目录；非空目录服务器会拒绝。" : "删除后无法恢复。",
      okText: "删除",
      okButtonProps: { danger: true },
      cancelText: "取消",
      onOk: async () => {
        try {
          await sftp.remove(entry);
          message.success("已删除");
        } catch (error) {
          message.error(describeError(error));
        }
      },
    });
  }

  async function pickAndUpload(): Promise<void> {
    try {
      await handleUpload(await pickUploadFiles());
    } catch (error) {
      message.error(describeError(error));
    }
  }

  // Tauri 的拖拽：事件是整个窗口的，只在拖到列表上方时才高亮，松开时上传到当前目录。
  // 用 ref 拿最新的 handleUpload，避免每次状态变化都重新订阅。
  const uploadRef = useRef(handleUpload);
  uploadRef.current = handleUpload;
  useEffect(() => {
    if (!supported) {
      return;
    }
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void getCurrentWebview()
      .onDragDropEvent((event) => {
        const payload = event.payload;
        const element = listRef.current;
        const over = element && "position" in payload && positionOver(element, payload.position);
        if (payload.type === "enter" || payload.type === "over") {
          setDragging(Boolean(over));
        } else if (payload.type === "drop") {
          setDragging(false);
          if (over) {
            void uploadRef.current(payload.paths);
          }
        } else {
          setDragging(false);
        }
      })
      .then((stop) => {
        if (disposed) {
          stop();
        } else {
          unlisten = stop;
        }
      })
      .catch(() => {});
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [supported]);

  /** 右键的目标：右键的行在勾选里就按整批勾选算。 */
  const contextTargets = useMemo<SftpEntry[]>(() => {
    if (!contextEntry) {
      return [];
    }
    return selected.includes(contextEntry.path) ? selectedEntries : [contextEntry];
  }, [contextEntry, selected, selectedEntries]);

  const menu: MenuProps = {
    items: [
      ...(contextEntry
        ? [
            {
              key: "download",
              icon: <DownloadOutlined />,
              label: contextTargets.length > 1 ? `下载所选 ${contextTargets.length} 项` : "下载",
              disabled: contextTargets.every((entry) => entry.isDir),
            },
            { key: "rename", icon: <EditOutlined />, label: "重命名" },
            { key: "delete", icon: <DeleteOutlined />, label: "删除", danger: true },
            { type: "divider" as const },
          ]
        : []),
      { key: "upload", icon: <UploadOutlined />, label: "上传文件到这里" },
      { key: "mkdir", icon: <FolderAddOutlined />, label: "新建文件夹" },
      { key: "refresh", icon: <ReloadOutlined />, label: "刷新" },
    ],
    onClick: ({ key, domEvent }) => {
      domEvent.stopPropagation();
      const entry = contextEntry;
      setContextEntry(null);
      if (key === "download" && entry) {
        void handleDownload(contextTargets);
      } else if (key === "rename" && entry) {
        setPrompt({ kind: "rename", entry });
      } else if (key === "delete" && entry) {
        handleRemove(entry);
      } else if (key === "upload") {
        void pickAndUpload();
      } else if (key === "mkdir") {
        setPrompt({ kind: "mkdir" });
      } else if (key === "refresh") {
        void sftp.refresh();
      }
    },
  };

  const columns: ColumnType<SftpEntry>[] = [
    {
      title: "名称",
      key: "name",
      render: (_, entry) => (
        <span
          className="tt-sftp-name"
          title={
            entry.permissions
              ? `${entry.permissions}${entry.isSymlink ? "（符号链接）" : ""}`
              : undefined
          }
        >
          {entry.isDir ? (
            <FolderOutlined className="tt-sftp-icon tt-sftp-icon--dir" />
          ) : (
            <FileOutlined className="tt-sftp-icon" />
          )}
          {entry.isDir ? (
            <button
              className="tt-sftp-link"
              onClick={(event) => {
                event.stopPropagation();
                void sftp.goTo(entry.path);
              }}
              type="button"
            >
              {entry.name}
            </button>
          ) : (
            <span className="tt-sftp-filename">{entry.name}</span>
          )}
        </span>
      ),
    },
    {
      title: "大小",
      key: "size",
      width: 76,
      render: (_, entry) => (entry.isDir ? "" : formatBytes(entry.size)),
    },
    {
      title: "修改时间",
      key: "modified",
      width: 96,
      render: (_, entry) => (entry.modified === null ? "" : formatShortDateTimeMs(entry.modified)),
    },
    {
      title: "",
      key: "actions",
      width: 84,
      render: (_, entry) => (
        <Space className="tt-sftp-row-actions" size={0}>
          {entry.isDir ? null : (
            <Button
              icon={<DownloadOutlined />}
              onClick={(event) => {
                event.stopPropagation();
                void handleDownload([entry]);
              }}
              size="small"
              title="下载"
              type="text"
            />
          )}
          <Button
            icon={<EditOutlined />}
            onClick={(event) => {
              event.stopPropagation();
              setPrompt({ kind: "rename", entry });
            }}
            size="small"
            title="重命名"
            type="text"
          />
          <Button
            danger
            icon={<DeleteOutlined />}
            onClick={(event) => {
              event.stopPropagation();
              handleRemove(entry);
            }}
            size="small"
            title="删除"
            type="text"
          />
        </Space>
      ),
    },
  ];

  let body: ReactNode = null;
  if (!supported) {
    body = (
      <div className="tt-sftp-note">
        <Alert
          description="浏览器调试模式拿不到本地文件，请在桌面端（bunx tauri dev 或安装包）里使用。"
          message="文件面板仅桌面端可用"
          showIcon
          type="info"
        />
      </div>
    );
  } else if (snapshot.sessionId === null) {
    body = (
      <div className="tt-sftp-note">
        <Alert
          description="终端连上后就能浏览它的文件系统、上传和下载。"
          message="终端未连接"
          showIcon
          type="warning"
        />
      </div>
    );
  } else if (snapshot.status === "opening") {
    body = (
      <div className="tt-sftp-note">
        <Spin size="small" />
        <span>正在打开…</span>
      </div>
    );
  } else if (snapshot.status === "error" || (snapshot.error && snapshot.path === null)) {
    body = (
      <div className="tt-sftp-note">
        <Alert
          action={
            <Button onClick={() => void sftp.open()} size="small" type="primary">
              重试
            </Button>
          }
          description={snapshot.error ?? "打开失败"}
          message="无法打开文件面板"
          showIcon
          type="error"
        />
      </div>
    );
  } else if (snapshot.loading && snapshot.entries.length === 0) {
    body = (
      <div className="tt-sftp-note">
        <Spin size="small" />
        <span>正在读取…</span>
      </div>
    );
  } else if (snapshot.error) {
    body = (
      <div className="tt-sftp-note">
        <Alert
          action={
            <Button onClick={() => void sftp.refresh()} size="small" type="primary">
              重试
            </Button>
          }
          description={snapshot.error}
          message="无法读取目录"
          showIcon
          type="error"
        />
      </div>
    );
  } else if (entries.length === 0) {
    body = (
      <div className="tt-sftp-note">
        <Empty
          description={
            snapshot.entries.length > 0 ? "只有隐藏文件（勾选「隐藏文件」显示）" : "目录是空的"
          }
          image={Empty.PRESENTED_IMAGE_SIMPLE}
        />
      </div>
    );
  } else {
    body = (
      <Table<SftpEntry>
        className="tt-table"
        columns={columns}
        onRow={(entry, index) => ({
          onContextMenu: (event) => {
            event.preventDefault();
            if (!selected.includes(entry.path)) {
              setSelected([entry.path]);
            }
            setContextEntry(entry);
          },
          onDoubleClick: () => {
            if (!entry.isDir) {
              void handleDownload([entry]);
            }
          },
          "data-index": index,
        })}
        pagination={false}
        rowClassName={() => "tt-sftp-row"}
        rowKey="path"
        rowSelection={{
          selectedRowKeys: selected,
          onChange: setSelected,
          getCheckboxProps: (entry) => ({ title: entry.name }),
        }}
        size="small"
        dataSource={entries}
      />
    );
  }

  const crumbs = sftp.breadcrumbs();

  return (
    <aside className="tt-sftp">
      <div className="tt-sftp-header">
        <Space size={6}>
          <FolderOutlined />
          <span className="tt-sftp-title">文件</span>
        </Space>
        <Button
          aria-label="关闭文件面板"
          icon={<CloseOutlined />}
          onClick={onClose}
          size="small"
          type="text"
        />
      </div>

      <div className="tt-sftp-toolbar">
        <Space size={0}>
          <Tooltip title="家目录">
            <Button
              disabled={!snapshot.home}
              icon={<HomeOutlined />}
              onClick={() => snapshot.home && void sftp.goTo(snapshot.home)}
              size="small"
              type="text"
            />
          </Tooltip>
          <Tooltip title="上一级">
            <Button
              disabled={!snapshot.path || snapshot.path === "/"}
              icon={<ArrowUpOutlined />}
              onClick={() => void sftp.up()}
              size="small"
              type="text"
            />
          </Tooltip>
          <Tooltip title="刷新">
            <Button
              disabled={!ready}
              icon={<ReloadOutlined />}
              onClick={() => void sftp.refresh()}
              size="small"
              type="text"
            />
          </Tooltip>
        </Space>
        <div className="tt-sftp-crumbs">
          {crumbs.map((crumb, index) => (
            <span key={crumb.path}>
              {index > 0 ? <span className="tt-sftp-crumb-sep">/</span> : null}
              <button
                className={`tt-sftp-crumb${index === crumbs.length - 1 ? " tt-sftp-crumb--current" : ""}`}
                onClick={() => void sftp.goTo(crumb.path)}
                title={crumb.path}
                type="button"
              >
                {crumb.name}
              </button>
            </span>
          ))}
        </div>
      </div>

      <div className="tt-sftp-actions-bar">
        <Space size={4}>
          <Button
            disabled={!ready}
            icon={<UploadOutlined />}
            onClick={() => void pickAndUpload()}
            size="small"
          >
            上传
          </Button>
          <Button
            disabled={!ready}
            icon={<FolderAddOutlined />}
            onClick={() => setPrompt({ kind: "mkdir" })}
            size="small"
          >
            新建文件夹
          </Button>
          {selectedEntries.some((entry) => !entry.isDir) ? (
            <Button
              icon={<DownloadOutlined />}
              onClick={() => void handleDownload(selectedEntries)}
              size="small"
              type="primary"
            >
              下载所选
            </Button>
          ) : null}
        </Space>
        <Checkbox
          checked={snapshot.showHidden}
          onChange={(event) => sftp.setShowHidden(event.target.checked)}
        >
          隐藏文件
        </Checkbox>
      </div>

      <Dropdown menu={menu} trigger={["contextMenu"]}>
        <div className={`tt-sftp-list${dragging ? " tt-sftp-list--dragging" : ""}`} ref={listRef}>
          {body}
          {dragging ? (
            <div className="tt-sftp-drop">
              <UploadOutlined />
              <span>松开以上传到当前目录</span>
            </div>
          ) : null}
        </div>
      </Dropdown>

      <SftpTransfers
        onCancel={sftp.cancel}
        onClear={sftp.clearFinished}
        transfers={snapshot.transfers}
      />

      <PromptModal
        initialValue=""
        key={`mkdir-${snapshot.path ?? ""}`}
        label="文件夹名称"
        okText="创建"
        onCancel={() => setPrompt(null)}
        onSubmit={(value) => sftp.mkdir(value)}
        open={prompt?.kind === "mkdir"}
        title="新建文件夹"
      />
      <PromptModal
        initialValue={prompt?.kind === "rename" ? prompt.entry.name : ""}
        key={`rename-${prompt?.kind === "rename" ? prompt.entry.path : ""}`}
        label="新名称"
        okText="重命名"
        onCancel={() => setPrompt(null)}
        onSubmit={(value) =>
          prompt?.kind === "rename" ? sftp.rename(prompt.entry, value) : Promise.resolve()
        }
        open={prompt?.kind === "rename"}
        title="重命名"
      />
    </aside>
  );
}
