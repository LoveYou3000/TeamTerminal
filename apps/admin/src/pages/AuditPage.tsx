import { Tabs, Typography } from "antd";
import { AuditLogsTab } from "./AuditLogsTab";
import { TerminalAccessTab } from "./TerminalAccessTab";

export function AuditPage() {
  return (
    <div>
      <Typography.Title level={4} style={{ marginTop: 0 }}>
        审计
      </Typography.Title>
      <Tabs
        defaultActiveKey="logs"
        items={[
          { key: "logs", label: "操作记录", children: <AuditLogsTab /> },
          { key: "access", label: "连接记录", children: <TerminalAccessTab /> },
        ]}
      />
    </div>
  );
}
