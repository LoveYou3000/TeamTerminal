/** 站内信：收件箱。点开未读消息即标为已读；删除只影响自己的收件箱。 */

import { CheckOutlined, DeleteOutlined, RightOutlined } from "@ant-design/icons";
import { MESSAGE_KIND_LABELS, type Message, type MessageFilter } from "@tt/shared";
import { App, Button, Card, Empty, Pagination, Popconfirm, Segmented, Tag, Typography } from "antd";
import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { getApi } from "../api/session";
import { NameAvatar } from "../components/NameAvatar";
import { PageHeader } from "../components/PageHeader";
import { formatDateTime } from "../lib/format";
import { useMessages } from "../state/MessagesContext";

const PAGE_SIZE = 20;

const FILTER_OPTIONS: { label: string; value: MessageFilter }[] = [
  { label: "全部", value: "all" },
  { label: "未读", value: "unread" },
];

interface InboxPage {
  items: Message[];
  total: number;
}

export function MessagesPage() {
  const { message } = App.useApp();
  const navigate = useNavigate();
  const { unread, refreshUnread } = useMessages();
  const [filter, setFilter] = useState<MessageFilter>("all");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<InboxPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [markingAll, setMarkingAll] = useState(false);

  /** silent：操作之后的静默刷新，不显示 loading。当前页被清空时退回上一页。 */
  const load = useCallback(
    async (options: { silent?: boolean } = {}) => {
      if (!options.silent) {
        setLoading(true);
      }
      try {
        const result = await getApi().listMessages({ filter, page, pageSize: PAGE_SIZE });
        if (result.items.length === 0 && result.total > 0 && page > 1) {
          setPage(page - 1);
          return;
        }
        setData(result);
      } catch (error) {
        message.error(error instanceof Error ? error.message : "消息加载失败");
      } finally {
        if (!options.silent) {
          setLoading(false);
        }
      }
    },
    [message, filter, page],
  );

  useEffect(() => {
    void load();
  }, [load]);

  // 未读数被轮询刷新（比如别处来了新消息）时，列表跟着静默刷新。
  // 本页自己的操作（标为已读、删除）只会让它变少，那些情况已经在操作里刷新过，这里只管「变多」。
  const seenUnread = useRef(unread);
  useEffect(() => {
    if (unread !== null && seenUnread.current !== null && unread > seenUnread.current) {
      void load({ silent: true });
    }
    seenUnread.current = unread;
  }, [unread, load]);

  const handleFilterChange = (next: MessageFilter) => {
    setFilter(next);
    setPage(1);
  };

  const reportError = useCallback(
    (error: unknown, fallback: string) => {
      message.error(error instanceof Error ? error.message : fallback);
    },
    [message],
  );

  /** 点开一条未读消息：标为已读，本地同步状态并刷新徽标。 */
  const markRead = useCallback(
    async (item: Message) => {
      if (item.readAt) {
        return;
      }
      const readAt = new Date().toISOString();
      setData((previous) =>
        previous
          ? {
              ...previous,
              items: previous.items.map((entry) =>
                entry.id === item.id ? { ...entry, readAt } : entry,
              ),
            }
          : previous,
      );
      try {
        await getApi().markMessageRead(item.id);
        // 「未读」筛选下这条要从未读列表里消失。
        if (filter === "unread") {
          await load({ silent: true });
        }
        await refreshUnread();
      } catch (error) {
        reportError(error, "标记失败");
        await load({ silent: true });
        void refreshUnread();
      }
    },
    [filter, load, refreshUnread, reportError],
  );

  const remove = useCallback(
    async (item: Message) => {
      try {
        await getApi().deleteMessage(item.id);
        await load({ silent: true });
        await refreshUnread();
      } catch (error) {
        reportError(error, "删除失败");
      }
    },
    [load, refreshUnread, reportError],
  );

  const markAll = useCallback(async () => {
    setMarkingAll(true);
    try {
      await getApi().markAllMessagesRead();
      message.success("已全部标为已读");
      await load({ silent: true });
      await refreshUnread();
    } catch (error) {
      reportError(error, "操作失败");
    } finally {
      setMarkingAll(false);
    }
  }, [load, message, refreshUnread, reportError]);

  const items = data?.items ?? [];
  const noUnread = unread === null || unread === 0;

  return (
    <div className="tt-page tt-page--narrow">
      <PageHeader
        subtitle="平台管理员和服务端发给你的通知"
        title="消息"
        extra={
          <Button
            disabled={noUnread}
            icon={<CheckOutlined />}
            loading={markingAll}
            onClick={() => void markAll()}
          >
            全部已读
          </Button>
        }
      />

      <div className="tt-message-toolbar">
        <Segmented<MessageFilter>
          options={FILTER_OPTIONS}
          value={filter}
          onChange={handleFilterChange}
        />
        <Typography.Text type="secondary">
          {unread === null ? "" : `${unread} 条未读`}
        </Typography.Text>
      </div>

      <Card className="tt-card tt-card--flush" loading={loading && data === null}>
        {items.length === 0 ? (
          <div className="tt-empty">
            <Empty description={filter === "unread" ? "没有未读消息" : "还没有收到过消息"} />
          </div>
        ) : (
          <div className="tt-message-list">
            {items.map((item) => (
              <MessageItem
                key={item.id}
                item={item}
                onOpen={markRead}
                onDelete={remove}
                onNavigate={(path) => void navigate(path)}
              />
            ))}
          </div>
        )}
      </Card>

      {data && data.total > PAGE_SIZE ? (
        <div className="tt-message-pagination">
          <Pagination
            current={page}
            pageSize={PAGE_SIZE}
            showSizeChanger={false}
            total={data.total}
            onChange={setPage}
          />
        </div>
      ) : null}
    </div>
  );
}

function MessageItem({
  item,
  onOpen,
  onDelete,
  onNavigate,
}: {
  item: Message;
  onOpen: (item: Message) => Promise<void>;
  onDelete: (item: Message) => Promise<void>;
  onNavigate: (path: string) => void;
}) {
  const unread = item.readAt === null;
  const senderName = item.sender ? item.sender.displayName || item.sender.username : null;

  return (
    // 「打开」区域是一个真正的按钮（点一下即标为已读），操作按钮放在它外面，互不嵌套。
    <div className={`tt-message${unread ? " tt-message--unread" : ""}`}>
      <span className="tt-message-dot" />
      <button
        aria-label={unread ? `标为已读：${item.title}` : item.title}
        className="tt-message-open"
        type="button"
        onClick={() => void onOpen(item)}
      >
        <div className="tt-message-head">
          <Tag bordered={false} color={item.kind === "system" ? "blue" : "geekblue"}>
            {MESSAGE_KIND_LABELS[item.kind]}
          </Tag>
          <span className="tt-message-title">{item.title}</span>
          <Typography.Text className="tt-message-time" type="secondary">
            {formatDateTime(item.createdAt)}
          </Typography.Text>
        </div>
        <div className="tt-message-meta">
          {senderName && item.sender ? (
            <>
              <NameAvatar name={senderName} size={18} />
              <span>{senderName}</span>
            </>
          ) : (
            <span>TeamTerminal</span>
          )}
          {unread ? <span className="tt-message-unread-tag">未读</span> : null}
        </div>
        <div className="tt-message-body">{item.body}</div>
      </button>
      <div className="tt-message-actions">
        {item.link ? (
          <Button
            icon={<RightOutlined />}
            size="small"
            onClick={() => onNavigate(item.link ?? "/")}
          >
            查看
          </Button>
        ) : null}
        {unread ? (
          <Button size="small" type="link" onClick={() => void onOpen(item)}>
            标为已读
          </Button>
        ) : null}
        <Popconfirm
          cancelText="取消"
          description="只从你的收件箱里删除，不影响其他人。"
          okText="删除"
          okButtonProps={{ danger: true }}
          title="删除这条消息？"
          onConfirm={() => void onDelete(item)}
        >
          <Button danger icon={<DeleteOutlined />} size="small" title="删除" type="text" />
        </Popconfirm>
      </div>
    </div>
  );
}
