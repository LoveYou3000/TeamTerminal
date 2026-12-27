/** 终端列表页：当前团队的终端，客户端筛选 + 表格 + 详情 / 新建 / 编辑 / 删除 / 连接。 */

import {
  CodeOutlined,
  DeleteOutlined,
  EditOutlined,
  EyeOutlined,
  PlusOutlined,
  PoweroffOutlined,
  UserOutlined,
} from "@ant-design/icons";
import type { Terminal } from "@tt/shared";
import {
  collectTags,
  credentialStatus,
  EMPTY_FILTER,
  filterTerminals,
  ROTATION_REMINDER_DAYS,
} from "@tt/shared";
import { TerminalFilterBar } from "@tt/ui";
import { Alert, App, Button, Card, Empty, Space, Table, Tag, Tooltip, Typography } from "antd";
import type { ColumnsType } from "antd/es/table";
import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { getApi } from "../api/session";
import { CredentialStatusTag, PermissionTag } from "../components/Badges";
import { PageHeader } from "../components/PageHeader";
import { TerminalDetailDrawer } from "../components/TerminalDetailDrawer";
import { TerminalFormModal } from "../components/TerminalFormModal";
import { formatDateTime, formatShortDateTime } from "../lib/format";
import { useSession } from "../state/SessionContext";
import { useTerminalSessions } from "../state/TerminalSessionsContext";

/**
 * 表格用固定布局：各列宽度写死，名称列吃剩余宽度。
 * 内容区比 MIN_TABLE_WIDTH 窄时（窗口接近最小宽度）表格横向滚动，而不是把列挤碎。
 */
const MIN_TABLE_WIDTH = 860;

export function TerminalListPage() {
  const { message, modal } = App.useApp();
  const navigate = useNavigate();
  const { currentTeam, currentTeamId, teams, teamsLoading, refreshTeams } = useSession();
  const { sessions, openTerminal } = useTerminalSessions();

  const [terminals, setTerminals] = useState<Terminal[]>([]);
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState(EMPTY_FILTER);
  const [detail, setDetail] = useState<Terminal | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Terminal | null>(null);

  /** 已经在标签栏里打开的终端 → 它的连接状态，用来在名称前打个小圆点。 */
  const opened = useMemo(
    () => new Map(sessions.map((session) => [session.terminalId, session.phase])),
    [sessions],
  );

  const loadTerminals = useCallback(
    async (teamId: string) => {
      setLoading(true);
      try {
        const { terminals: list } = await getApi().listTerminals(teamId);
        setTerminals(list);
      } catch (error) {
        message.error(error instanceof Error ? error.message : "终端列表加载失败");
      } finally {
        setLoading(false);
      }
    },
    [message],
  );

  useEffect(() => {
    setFilter(EMPTY_FILTER);
    setDetail(null);
    if (currentTeamId) {
      void loadTerminals(currentTeamId);
    } else {
      setTerminals([]);
    }
  }, [currentTeamId, loadTerminals]);

  async function reload(): Promise<void> {
    if (currentTeamId) {
      await loadTerminals(currentTeamId);
    }
  }

  const tags = useMemo(() => collectTags(terminals), [terminals]);
  const tagOptions = useMemo(() => tags.map((tag) => tag.name), [tags]);
  const filtered = useMemo(() => filterTerminals(terminals, filter), [terminals, filter]);

  /** 我能修改的终端里，凭据已过期或即将到期的数量。提醒只给能处理的人。 */
  const dueCount = useMemo(
    () =>
      terminals.filter((terminal) => {
        const status = credentialStatus(terminal.credentialExpiresAt);
        return terminal.myPermission === "rw" && (status === "expired" || status === "expiring");
      }).length,
    [terminals],
  );

  /** 已打开的终端名称前的小圆点；没打开时为 null。 */
  function renderOpenDot(terminal: Terminal): ReactNode {
    const phase = opened.get(terminal.id);
    if (!phase) {
      return null;
    }
    return (
      <span className={`tt-open-dot tt-phase--${phase}`} title="已在标签栏打开">
        <span className="tt-status-dot" />
      </span>
    );
  }

  function handleConnect(terminal: Terminal): void {
    setDetail(null);
    openTerminal(terminal);
  }

  function openCreateForm(): void {
    setEditing(null);
    setFormOpen(true);
  }

  function openEditForm(terminal: Terminal): void {
    setEditing(terminal);
    setFormOpen(true);
  }

  function handleDelete(terminal: Terminal): void {
    modal.confirm({
      title: "删除终端",
      content: `确定要删除「${terminal.name}」吗？删除后无法恢复。`,
      okText: "删除",
      okButtonProps: { danger: true },
      cancelText: "取消",
      onOk: async () => {
        try {
          await getApi().deleteTerminal(terminal.id);
          message.success("终端已删除");
          await reload();
        } catch (error) {
          message.error(error instanceof Error ? error.message : "删除失败");
        }
      },
    });
  }

  const columns: ColumnsType<Terminal> = [
    {
      title: "名称",
      dataIndex: "name",
      render: (name: string, record) => (
        <span className="tt-term-cell">
          <span className="tt-term-icon">
            <CodeOutlined />
          </span>
          <span className="tt-term-cell-text">
            <span className="tt-term-cell-name">
              {renderOpenDot(record)}
              <Typography.Text ellipsis strong>
                {name}
              </Typography.Text>
              <CredentialStatusTag expiresAt={record.credentialExpiresAt} />
            </span>
            {record.notes ? (
              <Typography.Text className="tt-term-cell-notes" ellipsis type="secondary">
                {record.notes}
              </Typography.Text>
            ) : null}
          </span>
        </span>
      ),
    },
    {
      title: "地址",
      key: "address",
      width: 176,
      render: (_, record) => {
        const address = `${record.address}:${record.port}`;
        return (
          <span className="tt-term-cell-text">
            <Typography.Text code copyable={{ text: address }}>
              {address}
            </Typography.Text>
            <Typography.Text className="tt-term-cell-user" type="secondary">
              <UserOutlined />
              {record.username}
            </Typography.Text>
          </span>
        );
      },
    },
    {
      title: "标签",
      key: "tags",
      width: 136,
      render: (_, record) =>
        record.tags.length > 0 ? (
          <Space size={[4, 4]} wrap>
            {record.tags.map((tag) => (
              <Tag bordered={false} key={tag.id}>
                {tag.name}
              </Tag>
            ))}
          </Space>
        ) : (
          <Typography.Text type="secondary">-</Typography.Text>
        ),
    },
    {
      title: "我的权限",
      key: "permission",
      width: 80,
      render: (_, record) => <PermissionTag permission={record.myPermission} />,
    },
    {
      // 两行：创建人 / 最近更新时间（紧凑格式，悬停看完整时间）
      title: "创建 / 更新",
      key: "creator-updated",
      width: 108,
      render: (_, record) => (
        <span className="tt-term-cell-text">
          <Typography.Text ellipsis style={{ maxWidth: "100%" }}>
            {record.createdBy.displayName || record.createdBy.username}
          </Typography.Text>
          <Tooltip title={formatDateTime(record.updatedAt)}>
            <Typography.Text className="tt-term-cell-user" type="secondary">
              {formatShortDateTime(record.updatedAt)}
            </Typography.Text>
          </Tooltip>
        </span>
      ),
    },
    {
      title: "操作",
      key: "actions",
      width: 186,
      // 窗口较窄、表格横向滚动时操作列固定在右侧，「连接」始终可见
      fixed: "right",
      render: (_, record) => (
        <Space size={4}>
          <Button
            icon={<PoweroffOutlined />}
            size="small"
            type="primary"
            onClick={() => handleConnect(record)}
          >
            连接
          </Button>
          <Tooltip title="详情">
            <Button
              aria-label="详情"
              icon={<EyeOutlined />}
              size="small"
              type="text"
              onClick={() => setDetail(record)}
            />
          </Tooltip>
          {record.myPermission === "rw" ? (
            <Tooltip title="编辑">
              <Button
                aria-label="编辑"
                icon={<EditOutlined />}
                size="small"
                type="text"
                onClick={() => openEditForm(record)}
              />
            </Tooltip>
          ) : null}
          {record.canDelete ? (
            <Tooltip title="删除">
              <Button
                aria-label="删除"
                danger
                icon={<DeleteOutlined />}
                size="small"
                type="text"
                onClick={() => handleDelete(record)}
              />
            </Tooltip>
          ) : null}
        </Space>
      ),
    },
  ];

  function renderEmpty(): ReactNode {
    if (!currentTeam) {
      return (
        <Empty
          description={teams.length === 0 ? "你还没有加入任何团队" : "请先选择一个团队"}
          image={Empty.PRESENTED_IMAGE_SIMPLE}
        >
          <Button type="primary" onClick={() => void navigate("/teams")}>
            去「我的团队」{teams.length === 0 ? "创建" : "选择"}团队
          </Button>
        </Empty>
      );
    }
    if (terminals.length === 0) {
      return (
        <Empty description="这个团队还没有终端" image={Empty.PRESENTED_IMAGE_SIMPLE}>
          <Button icon={<PlusOutlined />} type="primary" onClick={openCreateForm}>
            新建终端
          </Button>
        </Empty>
      );
    }
    return (
      <Empty description="没有符合筛选条件的终端" image={Empty.PRESENTED_IMAGE_SIMPLE}>
        <Button onClick={() => setFilter(EMPTY_FILTER)}>清除筛选</Button>
      </Empty>
    );
  }

  const subtitle = currentTeam ? (
    <>
      <span>
        团队 <b>{currentTeam.name}</b>
      </span>
      <span className="tt-dot-sep">·</span>
      <span>共 {terminals.length} 个终端</span>
      {tags.length > 0 ? (
        <>
          <span className="tt-dot-sep">·</span>
          <span>{tags.length} 个标签</span>
        </>
      ) : null}
      {terminals.length > 0 ? (
        <>
          <span className="tt-dot-sep">·</span>
          <span>双击任意一行可直接连接</span>
        </>
      ) : null}
    </>
  ) : (
    "请先选择一个团队"
  );

  // 加载团队或终端列表时用表格的 loading 态占位，避免先闪一下空状态。
  const showTable = teamsLoading || (currentTeam !== null && (filtered.length > 0 || loading));

  return (
    <div className="tt-page">
      <PageHeader
        extra={
          <Button
            disabled={!currentTeam}
            icon={<PlusOutlined />}
            type="primary"
            onClick={openCreateForm}
          >
            新建终端
          </Button>
        }
        subtitle={subtitle}
        title="终端"
      />
      <div className="tt-stack">
        {dueCount > 0 ? (
          <Card className="tt-card tt-toolbar">
            <Alert
              action={
                <Button
                  size="small"
                  type="primary"
                  onClick={() => setFilter({ ...EMPTY_FILTER, credential: "due" })}
                >
                  查看待轮换的终端
                </Button>
              }
              description="在主机上更换密码或私钥后，编辑终端填入新的凭据，就会记录一次轮换并重新计时。"
              message={`你有 ${dueCount} 台终端的凭据已过期或将在 ${ROTATION_REMINDER_DAYS} 天内到期`}
              showIcon
              type="warning"
            />
          </Card>
        ) : null}
        {terminals.length > 0 ? (
          <Card className="tt-card tt-toolbar">
            <TerminalFilterBar onChange={setFilter} tags={tags} value={filter} />
          </Card>
        ) : null}
        {showTable ? (
          <Card className="tt-card tt-card--flush" styles={{ body: { padding: 0 } }}>
            <Table<Terminal>
              className="tt-table"
              columns={columns}
              dataSource={currentTeam ? filtered : []}
              loading={loading || teamsLoading}
              onRow={(record) => ({
                onDoubleClick: () => handleConnect(record),
                className: "tt-row-clickable",
              })}
              pagination={{
                pageSize: 20,
                showSizeChanger: false,
                showTotal: (total) => `共 ${total} 条`,
              }}
              rowKey="id"
              scroll={{ x: MIN_TABLE_WIDTH }}
              size="middle"
              tableLayout="fixed"
            />
          </Card>
        ) : (
          <Card className="tt-card" styles={{ body: { padding: 0 } }}>
            <div className="tt-empty">{renderEmpty()}</div>
          </Card>
        )}
      </div>
      <TerminalDetailDrawer
        onClose={() => setDetail(null)}
        onConnect={handleConnect}
        open={detail !== null}
        terminal={detail}
      />
      <TerminalFormModal
        onCancel={() => {
          setFormOpen(false);
          setEditing(null);
        }}
        onSaved={() => {
          setFormOpen(false);
          setEditing(null);
          void reload();
          void refreshTeams();
        }}
        open={formOpen}
        tagOptions={tagOptions}
        teamId={currentTeamId}
        terminal={editing}
      />
    </div>
  );
}
