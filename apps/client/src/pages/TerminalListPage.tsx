/** 终端列表页：当前团队的终端，客户端筛选 + 表格 + 详情 / 新建 / 编辑 / 删除 / 连接。 */

import {
  DeleteOutlined,
  EditOutlined,
  EyeOutlined,
  PlusOutlined,
  PoweroffOutlined,
} from "@ant-design/icons";
import type { Terminal } from "@tt/shared";
import { collectTags, EMPTY_FILTER, filterTerminals } from "@tt/shared";
import { TerminalFilterBar } from "@tt/ui";
import { App, Button, Empty, Flex, Space, Table, Tag, Typography } from "antd";
import type { ColumnsType } from "antd/es/table";
import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { getApi } from "../api/session";
import { PermissionTag } from "../components/Badges";
import { TerminalDetailDrawer } from "../components/TerminalDetailDrawer";
import { TerminalFormModal } from "../components/TerminalFormModal";
import { formatDateTime } from "../lib/format";
import { useSession } from "../state/SessionContext";

export function TerminalListPage() {
  const { message, modal } = App.useApp();
  const navigate = useNavigate();
  const { currentTeam, currentTeamId, teams, refreshTeams } = useSession();

  const [terminals, setTerminals] = useState<Terminal[]>([]);
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState(EMPTY_FILTER);
  const [detail, setDetail] = useState<Terminal | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Terminal | null>(null);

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

  function openTerminal(terminal: Terminal): void {
    void navigate(`/terminal/${terminal.id}`);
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
      render: (name: string) => <Typography.Text strong>{name}</Typography.Text>,
    },
    {
      title: "地址",
      key: "address",
      render: (_, record) => (
        <Typography.Text code>{`${record.address}:${record.port}`}</Typography.Text>
      ),
    },
    { title: "用户名", dataIndex: "username" },
    {
      title: "标签",
      key: "tags",
      render: (_, record) =>
        record.tags.length > 0 ? (
          <Space size={4} wrap>
            {record.tags.map((tag) => (
              <Tag key={tag.id} style={{ marginInlineEnd: 0 }}>
                {tag.name}
              </Tag>
            ))}
          </Space>
        ) : (
          "-"
        ),
    },
    {
      title: "创建人",
      key: "creator",
      render: (_, record) => record.createdBy.displayName || record.createdBy.username,
    },
    {
      title: "我的权限",
      key: "permission",
      width: 100,
      render: (_, record) => <PermissionTag permission={record.myPermission} />,
    },
    {
      title: "更新时间",
      dataIndex: "updatedAt",
      width: 170,
      render: (value: string) => (
        <Typography.Text type="secondary">{formatDateTime(value)}</Typography.Text>
      ),
    },
    {
      title: "操作",
      key: "actions",
      width: 190,
      render: (_, record) => (
        <Space size={0}>
          <Button
            icon={<PoweroffOutlined />}
            size="small"
            type="link"
            onClick={() => openTerminal(record)}
          >
            连接
          </Button>
          <Button icon={<EyeOutlined />} size="small" type="link" onClick={() => setDetail(record)}>
            详情
          </Button>
          {record.myPermission === "rw" ? (
            <Button
              icon={<EditOutlined />}
              size="small"
              type="link"
              onClick={() => {
                setEditing(record);
                setFormOpen(true);
              }}
            >
              编辑
            </Button>
          ) : null}
          {record.canDelete ? (
            <Button
              danger
              icon={<DeleteOutlined />}
              size="small"
              type="link"
              onClick={() => handleDelete(record)}
            >
              删除
            </Button>
          ) : null}
        </Space>
      ),
    },
  ];

  function renderEmpty(): ReactNode {
    if (!currentTeam) {
      return (
        <Empty description={teams.length === 0 ? "你还没有加入任何团队" : "请先选择一个团队"}>
          <Button type="primary" onClick={() => navigate("/teams")}>
            去「我的团队」{teams.length === 0 ? "创建" : "选择"}团队
          </Button>
        </Empty>
      );
    }
    if (terminals.length === 0) {
      return (
        <Empty description="这个团队还没有终端">
          <Button
            icon={<PlusOutlined />}
            type="primary"
            onClick={() => {
              setEditing(null);
              setFormOpen(true);
            }}
          >
            新建终端
          </Button>
        </Empty>
      );
    }
    return (
      <Empty description="没有符合筛选条件的终端">
        <Button onClick={() => setFilter(EMPTY_FILTER)}>清除筛选</Button>
      </Empty>
    );
  }

  return (
    <div style={{ padding: 24, height: "100%" }}>
      <Flex align="center" justify="space-between" style={{ marginBottom: 16 }} wrap="wrap">
        <Space>
          <Typography.Title level={4} style={{ margin: 0 }}>
            终端
          </Typography.Title>
          {currentTeam ? (
            <Typography.Text type="secondary">{currentTeam.name}</Typography.Text>
          ) : null}
        </Space>
        <Button
          disabled={!currentTeam}
          icon={<PlusOutlined />}
          type="primary"
          onClick={() => {
            setEditing(null);
            setFormOpen(true);
          }}
        >
          新建终端
        </Button>
      </Flex>
      {terminals.length > 0 ? (
        <div style={{ marginBottom: 16 }}>
          <TerminalFilterBar onChange={setFilter} tags={tags} value={filter} />
        </div>
      ) : null}
      {currentTeam && filtered.length > 0 ? (
        <Table<Terminal>
          columns={columns}
          dataSource={filtered}
          loading={loading}
          onRow={(record) => ({
            onDoubleClick: () => openTerminal(record),
            style: { cursor: "pointer" },
          })}
          pagination={{
            pageSize: 20,
            showSizeChanger: false,
            showTotal: (total) => `共 ${total} 条`,
          }}
          rowKey="id"
          size="middle"
        />
      ) : (
        <div style={{ padding: "48px 0" }}>{renderEmpty()}</div>
      )}
      <TerminalDetailDrawer
        onClose={() => setDetail(null)}
        onConnect={(terminal) => {
          setDetail(null);
          openTerminal(terminal);
        }}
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
