import {
  DesktopOutlined,
  LinkOutlined,
  ReloadOutlined,
  TeamOutlined,
  UserOutlined,
} from "@ant-design/icons";
import type { AdminStats, AuditLog } from "@tt/shared";
import { App, Button, Card, Col, Row, Statistic, Table } from "antd";
import type { ReactNode } from "react";
import { useCallback, useEffect, useState } from "react";
import { api, getErrorMessage } from "../api/client";
import { auditLogColumns } from "../components/auditColumns";
import { PageHeader } from "../components/PageHeader";

export function OverviewPage() {
  const { message } = App.useApp();
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [statsRes, logsRes] = await Promise.all([
        api.adminStats(),
        api.adminListAuditLogs({ page: 1, pageSize: 10 }),
      ]);
      setStats(statsRes);
      setLogs(logsRes.items);
    } catch (error) {
      message.error(getErrorMessage(error));
    } finally {
      setLoading(false);
    }
  }, [message]);

  useEffect(() => {
    void load();
  }, [load]);

  const cards: { title: string; value: number | undefined; icon: ReactNode }[] = [
    { title: "用户", value: stats?.users, icon: <UserOutlined /> },
    { title: "团队", value: stats?.teams, icon: <TeamOutlined /> },
    { title: "终端", value: stats?.terminals, icon: <DesktopOutlined /> },
    { title: "未结束连接", value: stats?.activeAccess, icon: <LinkOutlined /> },
  ];

  return (
    <div>
      <PageHeader
        title="概览"
        extra={
          <Button icon={<ReloadOutlined />} onClick={() => void load()}>
            刷新
          </Button>
        }
      />
      <Row gutter={[16, 16]}>
        {cards.map((card) => (
          <Col xs={12} md={6} key={card.title}>
            <Card loading={stats === null}>
              <Statistic title={card.title} value={card.value ?? 0} prefix={card.icon} />
            </Card>
          </Col>
        ))}
      </Row>
      <Card title="最近操作记录" style={{ marginTop: 16 }}>
        <Table
          rowKey="id"
          columns={auditLogColumns(false)}
          dataSource={logs}
          loading={loading}
          size="middle"
          pagination={false}
        />
      </Card>
    </div>
  );
}
