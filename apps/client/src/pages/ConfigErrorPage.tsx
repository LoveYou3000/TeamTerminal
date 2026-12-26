/** 配置错误页：app.config.json 缺失或无效时显示（正常打包不会出现）。 */

import { Alert, Card, Typography } from "antd";

export function ConfigErrorPage({ error }: { error: string }) {
  return (
    <div
      style={{
        height: "100%",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 24,
      }}
    >
      <Card style={{ width: 480 }}>
        <Typography.Title level={4}>客户端配置无效</Typography.Title>
        <Alert showIcon type="error" message={error} />
        <Typography.Paragraph type="secondary" style={{ marginTop: 16, marginBottom: 0 }}>
          服务器地址在打包时写入客户端，无法在应用里修改。请联系管理员重新打包。
        </Typography.Paragraph>
      </Card>
    </div>
  );
}
