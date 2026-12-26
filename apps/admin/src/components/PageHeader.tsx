import { Typography } from "antd";
import type { ReactNode } from "react";

/** 页面标题行：左侧标题、右侧操作区。 */
export function PageHeader({ title, extra }: { title: string; extra?: ReactNode }) {
  return (
    <div className="page-header">
      <Typography.Title level={4}>{title}</Typography.Title>
      {extra ? <div>{extra}</div> : null}
    </div>
  );
}
