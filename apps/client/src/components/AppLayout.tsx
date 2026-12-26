/** 全局布局：左侧边栏（团队切换器 + 菜单 + 用户菜单）与内容区。 */

import {
  ApiOutlined,
  CodeOutlined,
  LogoutOutlined,
  TeamOutlined,
  UserOutlined,
} from "@ant-design/icons";
import { App, Avatar, Button, Dropdown, Layout, Menu, Select, Space, Typography } from "antd";
import { Outlet, useLocation, useNavigate } from "react-router";
import { forgetToken, getApi } from "../api/session";
import { useSession } from "../state/SessionContext";

const { Sider, Content } = Layout;

export function AppLayout() {
  const { message, modal } = App.useApp();
  const navigate = useNavigate();
  const location = useLocation();
  const { user, setUser, teams, teamsLoading, currentTeamId, switchTeam } = useSession();

  const selectedKey = location.pathname.startsWith("/teams")
    ? "/teams"
    : location.pathname.startsWith("/me")
      ? "/me"
      : "/";

  async function handleLogout(): Promise<void> {
    try {
      await getApi().logout();
    } catch {
      // 服务端登出失败不影响本地退出
    }
    await forgetToken();
    setUser(null);
    message.success("已退出登录");
    navigate("/login", { replace: true });
  }

  const userMenu = {
    items: [
      { key: "me", icon: <UserOutlined />, label: "修改密码" },
      { key: "setup", icon: <ApiOutlined />, label: "更换服务器" },
      { type: "divider" as const },
      { key: "logout", icon: <LogoutOutlined />, label: "退出登录", danger: true },
    ],
    onClick: ({ key }: { key: string }) => {
      if (key === "me") {
        navigate("/me");
      } else if (key === "setup") {
        navigate("/setup");
      } else if (key === "logout") {
        modal.confirm({
          title: "退出登录",
          content: "确定要退出当前账号吗？",
          okText: "退出",
          cancelText: "取消",
          onOk: () => handleLogout(),
        });
      }
    },
  };

  return (
    <Layout style={{ height: "100vh" }}>
      <Sider width={220} style={{ display: "flex", flexDirection: "column" }}>
        <div
          style={{
            height: "100%",
            display: "flex",
            flexDirection: "column",
          }}
        >
          <div style={{ padding: "16px 16px 4px" }}>
            <Typography.Text style={{ color: "rgba(255,255,255,0.45)", fontSize: 12 }}>
              当前团队
            </Typography.Text>
            <Select
              loading={teamsLoading}
              onChange={(teamId: string) => {
                switchTeam(teamId);
                navigate("/");
              }}
              options={teams.map((team) => ({
                value: team.id,
                label: team.name,
              }))}
              placeholder={teams.length === 0 ? "还没有团队" : "选择团队"}
              size="small"
              style={{ marginTop: 4, width: "100%" }}
              value={currentTeamId ?? undefined}
            />
            {teams.length === 0 ? (
              <Button
                block
                size="small"
                style={{ marginTop: 8 }}
                type="dashed"
                onClick={() => navigate("/teams")}
              >
                去创建团队
              </Button>
            ) : null}
          </div>
          <Menu
            items={[
              { key: "/", icon: <CodeOutlined />, label: "终端" },
              { key: "/teams", icon: <TeamOutlined />, label: "我的团队" },
            ]}
            mode="inline"
            onClick={({ key }) => navigate(key)}
            selectedKeys={[selectedKey]}
            style={{ flex: 1, borderInlineEnd: "none" }}
            theme="dark"
          />
          <div style={{ padding: 12, borderTop: "1px solid rgba(255,255,255,0.1)" }}>
            <Dropdown menu={userMenu} placement="topLeft" trigger={["click"]}>
              <Space style={{ cursor: "pointer", width: "100%" }}>
                <Avatar icon={<UserOutlined />} size="small" />
                <Typography.Text style={{ color: "rgba(255,255,255,0.85)" }}>
                  {user.displayName || user.username}
                </Typography.Text>
              </Space>
            </Dropdown>
          </div>
        </div>
      </Sider>
      <Layout>
        <Content style={{ height: "100%", overflow: "auto" }}>
          <Outlet />
        </Content>
      </Layout>
    </Layout>
  );
}
