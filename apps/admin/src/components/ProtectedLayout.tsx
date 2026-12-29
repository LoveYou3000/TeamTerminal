import {
  AuditOutlined,
  DashboardOutlined,
  KeyOutlined,
  LogoutOutlined,
  NotificationOutlined,
  TeamOutlined,
  UserOutlined,
} from "@ant-design/icons";
import { ApiError } from "@tt/shared";
import type { MenuProps } from "antd";
import { Button, Layout, Menu, Result, Space, Spin } from "antd";
import { useCallback, useEffect, useState } from "react";
import { Outlet, useLocation, useNavigate } from "react-router";
import { api, getErrorMessage } from "../api/client";
import { useAuth } from "../auth";
import { formatUser } from "../utils/format";

const MENU_ITEMS: MenuProps["items"] = [
  { key: "/", icon: <DashboardOutlined />, label: "概览" },
  { key: "/users", icon: <UserOutlined />, label: "用户" },
  { key: "/teams", icon: <TeamOutlined />, label: "团队" },
  { key: "/messages", icon: <NotificationOutlined />, label: "站内信" },
  { key: "/credentials", icon: <KeyOutlined />, label: "凭据轮换" },
  { key: "/audit", icon: <AuditOutlined />, label: "审计" },
];

/** 受保护布局：启动时查询当前用户，非平台管理员显示无权访问。 */
export function ProtectedLayout() {
  const { user, setUser } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [checking, setChecking] = useState(user === null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    // 刚登录过（SPA 内跳转）时已有用户信息，无需再查；重试时由 checking 重新触发
    if (user !== null || !checking) {
      return;
    }
    let cancelled = false;
    api
      .me()
      .then((res) => {
        if (!cancelled) {
          setUser(res.user);
        }
      })
      .catch((error) => {
        // 401 由 api 客户端统一跳转登录页，这里只处理其他错误
        if (!cancelled && !(error instanceof ApiError && error.status === 401)) {
          setLoadError(getErrorMessage(error));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setChecking(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [user, setUser, checking]);

  const retry = useCallback(() => {
    setLoadError(null);
    setChecking(true);
  }, []);

  const handleLogout = useCallback(async () => {
    try {
      await api.logout();
    } catch {
      // 会话可能已失效，忽略
    }
    setUser(null);
    navigate("/login", { replace: true });
  }, [setUser, navigate]);

  if (checking) {
    return (
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          minHeight: "100vh",
        }}
      >
        <Spin size="large" />
      </div>
    );
  }

  // 401 已跳转登录页，等待路由切换
  if (user === null) {
    if (loadError !== null) {
      return (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            minHeight: "100vh",
          }}
        >
          <Result
            status="error"
            title="加载失败"
            subTitle={loadError}
            extra={
              <Button type="primary" onClick={retry}>
                重试
              </Button>
            }
          />
        </div>
      );
    }
    return null;
  }

  if (!user.isPlatformAdmin) {
    return (
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          minHeight: "100vh",
        }}
      >
        <Result
          status="403"
          title="无权访问"
          subTitle="该后台仅限平台管理员使用，请使用平台管理员账号登录。"
          extra={
            <Button type="primary" onClick={() => void handleLogout()}>
              退出登录
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <Layout style={{ minHeight: "100vh" }}>
      <Layout.Sider width={220}>
        <div className="admin-logo">
          <span className="admin-logo-title">TeamTerminal</span>
          <span className="admin-logo-subtitle">平台管理后台</span>
        </div>
        <Menu
          theme="dark"
          mode="inline"
          items={MENU_ITEMS}
          selectedKeys={[location.pathname]}
          onClick={({ key }) => {
            navigate(String(key));
          }}
        />
      </Layout.Sider>
      <Layout>
        <Layout.Header className="admin-header">
          <Space size={12}>
            <UserOutlined />
            <span>{formatUser(user)}</span>
            <Button icon={<LogoutOutlined />} onClick={() => void handleLogout()}>
              退出登录
            </Button>
          </Space>
        </Layout.Header>
        <Layout.Content style={{ padding: 24 }}>
          <Outlet />
        </Layout.Content>
      </Layout>
    </Layout>
  );
}
