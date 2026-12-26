/**
 * 团队设置 - 终端权限页签：矩阵（行 = 终端，列 = 成员）。
 * 普通成员格子可切换只读 / 读写；管理员与创建者锁定为读写。
 * 支持按行、按列批量设置；有未保存改动时离开会提示。
 */

import { DownOutlined, MoreOutlined } from "@ant-design/icons";
import type { PermissionMatrix, TeamRole, Terminal } from "@tt/shared";
import { App, Button, Dropdown, Select, Space, Spin, Table, Typography } from "antd";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useBlocker } from "react-router";
import { getApi } from "../../api/session";
import { PermissionTag, RoleTag } from "../../components/Badges";
import { NameAvatar } from "../../components/NameAvatar";
import {
  collectSaveGrants,
  grantKey,
  isCellEditable,
  lockedCellBadge,
  parseGrants,
  serializeGrants,
} from "../../lib/permissions";

/** 矩阵列里只需要这些成员字段。 */
interface MatrixMember {
  userId: string;
  username: string;
  displayName: string;
  role: TeamRole;
}

export function PermissionsPanel({ teamId }: { teamId: string }) {
  const { message, modal } = App.useApp();
  const [matrix, setMatrix] = useState<PermissionMatrix | null>(null);
  const [terminals, setTerminals] = useState<Terminal[]>([]);
  const [granted, setGranted] = useState<ReadonlySet<string>>(new Set());
  const [baseline, setBaseline] = useState("");
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);

  const creatorIds = useMemo(
    () => new Map(terminals.map((terminal) => [terminal.id, terminal.createdBy.id])),
    [terminals],
  );

  const dirty = matrix !== null && serializeGrants(granted) !== baseline;

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const [permissionResult, terminalResult] = await Promise.all([
        getApi().getPermissionMatrix(teamId),
        getApi().listTerminals(teamId),
      ]);
      setMatrix(permissionResult.matrix);
      setTerminals(terminalResult.terminals);
      const initial = parseGrants(permissionResult.matrix);
      setGranted(initial);
      setBaseline(serializeGrants(initial));
    } catch (error) {
      message.error(error instanceof Error ? error.message : "权限矩阵加载失败");
    } finally {
      setLoading(false);
    }
  }, [teamId, message]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      dirty && currentLocation.pathname !== nextLocation.pathname,
  );

  useEffect(() => {
    if (blocker.state !== "blocked") {
      return;
    }
    modal.confirm({
      title: "有未保存的改动",
      content: "离开将丢失尚未保存的权限修改，确定要离开吗？",
      okText: "离开",
      okButtonProps: { danger: true },
      cancelText: "继续编辑",
      onOk: () => {
        blocker.proceed();
      },
      onCancel: () => {
        blocker.reset();
      },
    });
  }, [blocker.state, blocker, modal]);

  function setCell(member: MatrixMember, terminalId: string, rw: boolean): void {
    setGranted((previous) => {
      const next = new Set(previous);
      const key = grantKey(member.userId, terminalId);
      if (rw) {
        next.add(key);
      } else {
        next.delete(key);
      }
      return next;
    });
  }

  function setColumn(member: MatrixMember, rw: boolean): void {
    if (!matrix) {
      return;
    }
    setGranted((previous) => {
      const next = new Set(previous);
      for (const terminal of matrix.terminals) {
        if (!isCellEditable(member, terminal.id, creatorIds)) {
          continue;
        }
        const key = grantKey(member.userId, terminal.id);
        if (rw) {
          next.add(key);
        } else {
          next.delete(key);
        }
      }
      return next;
    });
  }

  function setRow(terminalId: string, rw: boolean): void {
    if (!matrix) {
      return;
    }
    setGranted((previous) => {
      const next = new Set(previous);
      for (const member of matrix.members) {
        if (!isCellEditable(member, terminalId, creatorIds)) {
          continue;
        }
        const key = grantKey(member.userId, terminalId);
        if (rw) {
          next.add(key);
        } else {
          next.delete(key);
        }
      }
      return next;
    });
  }

  async function handleSave(): Promise<void> {
    if (!matrix || saving) {
      return;
    }
    const grants = collectSaveGrants(matrix, creatorIds, granted);
    setSaving(true);
    try {
      const { matrix: updated } = await getApi().setPermissionMatrix(teamId, { grants });
      setMatrix(updated);
      const initial = parseGrants(updated);
      setGranted(initial);
      setBaseline(serializeGrants(initial));
      message.success("权限已保存");
    } catch (error) {
      message.error(error instanceof Error ? error.message : "保存失败");
    } finally {
      setSaving(false);
    }
  }

  if (loading || !matrix) {
    return (
      <div className="tt-page--center" style={{ padding: "48px 0" }}>
        <Spin />
        <Typography.Text type="secondary">加载权限矩阵…</Typography.Text>
      </div>
    );
  }

  const batchMenu = (onSet: (rw: boolean) => void) => ({
    items: [
      { key: "rw", label: "全部设为读写" },
      { key: "ro", label: "全部设为只读" },
    ],
    onClick: ({ key }: { key: string }) => {
      onSet(key === "rw");
    },
  });

  const columns = [
    {
      title: "终端",
      dataIndex: "name",
      fixed: "left" as const,
      width: 180,
      render: (name: string) => <Typography.Text strong>{name}</Typography.Text>,
    },
    ...matrix.members.map((member) => {
      const name = member.displayName || member.username;
      return {
        title: (
          <Space size={6}>
            <NameAvatar name={name} size={22} />
            <span>{name}</span>
            {member.role === "admin" ? <RoleTag role={member.role} /> : null}
            <Dropdown menu={batchMenu((rw) => setColumn(member, rw))} trigger={["click"]}>
              <Button icon={<MoreOutlined />} size="small" type="text" />
            </Dropdown>
          </Space>
        ),
        key: `member-${member.userId}`,
        width: 190,
        render: (_: unknown, terminal: { id: string }) => {
          const badge = lockedCellBadge(member.role, creatorIds.get(terminal.id) === member.userId);
          if (badge) {
            return (
              <Space size={4}>
                <PermissionTag permission="rw" />
                <Typography.Text type="secondary">{badge}</Typography.Text>
              </Space>
            );
          }
          return (
            <Select
              onChange={(value) => setCell(member, terminal.id, value === "rw")}
              options={[
                { value: "ro", label: "只读" },
                { value: "rw", label: "读写" },
              ]}
              size="small"
              style={{ width: 96 }}
              value={granted.has(grantKey(member.userId, terminal.id)) ? "rw" : "ro"}
            />
          );
        },
      };
    }),
    {
      title: "按行设置",
      key: "row-actions",
      width: 110,
      render: (_: unknown, terminal: { id: string }) => (
        <Dropdown menu={batchMenu((rw) => setRow(terminal.id, rw))} trigger={["click"]}>
          <Button size="small">
            批量 <DownOutlined />
          </Button>
        </Dropdown>
      ),
    },
  ];

  return (
    <div>
      <div className="tt-toolbar-row">
        <Typography.Text type="secondary">
          普通成员默认只读；提升为读写后可修改终端连接信息。管理员与终端创建者始终为读写。
        </Typography.Text>
        <Button disabled={!dirty} loading={saving} onClick={() => void handleSave()} type="primary">
          保存
        </Button>
      </div>
      <Table
        className="tt-table"
        columns={columns}
        dataSource={matrix.terminals}
        loading={loading}
        pagination={false}
        rowKey="id"
        scroll={{ x: "max-content" }}
        size="middle"
      />
      {matrix.terminals.length === 0 ? (
        <div className="tt-empty">
          <Typography.Text type="secondary">该团队还没有终端。</Typography.Text>
        </div>
      ) : null}
    </div>
  );
}
