/** 页面标题行：左侧标题 + 说明（可带返回按钮），右侧操作区。 */

import { ArrowLeftOutlined } from "@ant-design/icons";
import { Button, Typography } from "antd";
import type { ReactNode } from "react";
import { useNavigate } from "react-router";

export interface PageHeaderProps {
  title: ReactNode;
  subtitle?: ReactNode;
  extra?: ReactNode;
  /** 传入时在标题前显示返回按钮，点击回到该路径。 */
  backTo?: string;
}

export function PageHeader({ title, subtitle, extra, backTo }: PageHeaderProps) {
  const navigate = useNavigate();
  return (
    <div className="tt-page-header">
      <div className="tt-page-header-main">
        {backTo ? (
          <Button icon={<ArrowLeftOutlined />} onClick={() => void navigate(backTo)} />
        ) : null}
        <div className="tt-page-header-text">
          <Typography.Title level={4} className="tt-page-title">
            {title}
          </Typography.Title>
          {subtitle ? <div className="tt-page-subtitle">{subtitle}</div> : null}
        </div>
      </div>
      {extra ? <div className="tt-page-header-extra">{extra}</div> : null}
    </div>
  );
}
