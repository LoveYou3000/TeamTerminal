import { ROTATION_REMINDER_DAYS } from "@tt/shared";
import { Tabs, Typography } from "antd";
import { CredentialRotationsTab } from "./CredentialRotationsTab";
import { TerminalCredentialsTab } from "./TerminalCredentialsTab";

/** 凭据轮换：哪些终端的密码或私钥该换了，以及历次轮换记录。 */
export function CredentialPage() {
  return (
    <div>
      <Typography.Title level={4} style={{ marginTop: 0 }}>
        凭据轮换
      </Typography.Title>
      <Typography.Paragraph type="secondary">
        终端的密码或私钥可以设置有效期，到期前 {ROTATION_REMINDER_DAYS}{" "}
        天开始提醒有读写权限的成员。这里看全平台的情况，创建人一栏用来找到负责的人。
      </Typography.Paragraph>
      <Tabs
        defaultActiveKey="due"
        items={[
          { key: "due", label: "待轮换的终端", children: <TerminalCredentialsTab /> },
          { key: "rotations", label: "轮换记录", children: <CredentialRotationsTab /> },
        ]}
      />
    </div>
  );
}
