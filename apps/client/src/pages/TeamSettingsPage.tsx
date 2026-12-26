/** 团队设置：成员管理 + 终端权限矩阵。仅团队管理员可进入。 */

import { ArrowLeftOutlined } from "@ant-design/icons";
import type { Team } from "@tt/shared";
import { Button, Result, Space, Spin, Tabs, Typography } from "antd";
import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { getApi } from "../api/session";
import { MembersPanel } from "./team/MembersPanel";
import { PermissionsPanel } from "./team/PermissionsPanel";

type PageStatus = "loading" | "ready" | "denied" | "error";

export function TeamSettingsPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const [team, setTeam] = useState<Team | null>(null);
  const [status, setStatus] = useState<PageStatus>("loading");
  const [errorMessage, setErrorMessage] = useState("");

  useEffect(() => {
    let cancelled = false;
    setStatus("loading");
    setTeam(null);
    getApi()
      .getTeam(id)
      .then(({ team: fetched }) => {
        if (cancelled) {
          return;
        }
        setTeam(fetched);
        setStatus(fetched.myRole === "admin" ? "ready" : "denied");
      })
      .catch((error: unknown) => {
        if (cancelled) {
          return;
        }
        if (
          typeof error === "object" &&
          error !== null &&
          "status" in error &&
          error.status === 403
        ) {
          setStatus("denied");
        } else {
          setStatus("error");
          setErrorMessage(error instanceof Error ? error.message : "加载失败");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  if (status === "loading") {
    return (
      <div
        style={{
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          gap: 12,
        }}
      >
        <Spin />
        <Typography.Text type="secondary">加载中…</Typography.Text>
      </div>
    );
  }

  if (status === "denied") {
    return (
      <Result
        extra={<Button onClick={() => navigate("/teams")}>返回我的团队</Button>}
        status="403"
        subTitle="只有团队管理员可以进入团队设置。"
        title="无权访问"
      />
    );
  }

  if (status === "error" || !team) {
    return (
      <Result
        extra={<Button onClick={() => navigate("/teams")}>返回我的团队</Button>}
        status="error"
        subTitle={errorMessage || "团队不存在或已被删除。"}
        title="加载失败"
      />
    );
  }

  return (
    <div style={{ padding: 24 }}>
      <Space align="center" style={{ marginBottom: 16 }}>
        <Button icon={<ArrowLeftOutlined />} onClick={() => navigate("/teams")}>
          返回
        </Button>
        <Typography.Title level={4} style={{ margin: 0 }}>
          团队设置：{team.name}
        </Typography.Title>
      </Space>
      <Tabs
        destroyInactiveTabPane
        items={[
          { key: "members", label: "成员", children: <MembersPanel teamId={team.id} /> },
          {
            key: "permissions",
            label: "终端权限",
            children: <PermissionsPanel teamId={team.id} />,
          },
        ]}
      />
    </div>
  );
}
