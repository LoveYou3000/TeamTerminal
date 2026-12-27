import {
  DesktopOutlined,
  KeyOutlined,
  LinkOutlined,
  ReloadOutlined,
  TeamOutlined,
  UserOutlined,
} from "@ant-design/icons";
import type { AdminStats, AuditLog } from "@tt/shared";
import { App, Button, Card, Col, Row, Statistic, Table, Typography } from "antd";
import type { ReactNode } from "react";
import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { api, getErrorMessage } from "../api/client";
import { auditLogColumns } from "../components/auditColumns";
import { PageHeader } from "../components/PageHeader";

export function OverviewPage() {
  const { message } = App.useApp();
  const navigate = useNavigate();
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

  const due = stats ? stats.expiredCredentials + stats.expiringCredentials : 0;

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
          <Col flex="1 1 150px" key={card.title}>
            <Card loading={stats === null}>
              <Statistic title={card.title} value={card.value ?? 0} prefix={card.icon} />
            </Card>
          </Col>
        ))}
        <Col flex="1 1 150px">
          {/* 点击进入凭据轮换页，待轮换的数量不为 0 时用提醒色 */}
          <Card
            hoverable
            loading={stats === null}
            onClick={() => void navigate("/credentials")}
            style={{ cursor: "pointer" }}
          >
            <Statistic
              prefix={<KeyOutlined />}
              suffix={
                due > 0 ? (
                  <Typography.Text style={{ fontSize: 12 }} type="secondary">
                    已过期 {stats?.expiredCredentials ?? 0}
                  </Typography.Text>
                ) : null
              }
              title="待轮换凭据"
              value={due}
              valueStyle={due > 0 ? { color: "#d97706" } : undefined}
            />
          </Card>
        </Col>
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
