/** 全局布局：左侧边栏（品牌区 + 团队切换器 + 菜单 + 用户菜单）、终端标签栏与内容区。 */

import {
  BellOutlined,
  CodeOutlined,
  DownOutlined,
  KeyOutlined,
  LogoutOutlined,
  TeamOutlined,
} from "@ant-design/icons";
import { App, Dropdown, Layout, Menu, Typography } from "antd";
import { Outlet, useLocation, useNavigate } from "react-router";
import { forgetToken, getApi } from "../api/session";
import { formatCountBadge } from "../lib/format";
import { MessagesProvider, useMessages } from "../state/MessagesContext";
import { useSession } from "../state/SessionContext";
import { SftpProvider } from "../state/SftpContext";
import { TerminalSessionsProvider, useTerminalSessions } from "../state/TerminalSessionsContext";
import { AppLogo } from "./AppLogo";
import { NameAvatar } from "./NameAvatar";
import { TerminalTabs } from "./TerminalTabs";

const { Sider, Content } = Layout;

/** 侧边栏「终端」菜单后面的小徽标：当前打开的终端数。 */
function OpenTerminalCount() {
  const { sessions } = useTerminalSessions();
  if (sessions.length === 0) {
    return null;
  }
  return <span className="tt-sider-count">{sessions.length}</span>;
}

/** 侧边栏「消息」菜单后面的小徽标：未读站内信数，超过 99 显示 99+。 */
function UnreadMessageCount() {
  const { unread } = useMessages();
  if (unread === null || unread === 0) {
    return null;
  }
  return <span className="tt-sider-count tt-sider-count--unread">{formatCountBadge(unread)}</span>;
}

/**
 * 全局布局：左侧边栏（品牌区 + 团队切换器 + 菜单 + 用户菜单）、终端标签栏与内容区。
 * 外面套一层终端会话管理器，登出时要先把它手里的会话全部结束；
 * 它里面套一层 SFTP 会话管理器，跟着终端会话挂上 / 摘掉；
 * 再套一层站内信未读数，它跟着登录状态一起建立和销毁。
 */
export function AppLayout() {
  return (
    <MessagesProvider>
      <TerminalSessionsProvider>
        <SftpProvider>
          <AppShell />
        </SftpProvider>
      </TerminalSessionsProvider>
    </MessagesProvider>
  );
}

function AppShell() {
  const { message, modal } = App.useApp();
  const navigate = useNavigate();
  const location = useLocation();
  const { user, setUser, teams, teamsLoading, currentTeam, currentTeamId, switchTeam } =
    useSession();
  const { closeAll: closeAllTerminals } = useTerminalSessions();

  const selectedKey = location.pathname.startsWith("/teams")
    ? "/teams"
    : location.pathname.startsWith("/me")
      ? "/me"
      : location.pathname.startsWith("/messages")
        ? "/messages"
        : "/";

  async function handleLogout(): Promise<void> {
    // 先结束所有终端会话并上报访问结束：登出后令牌失效，这些记录就报不上了。
    await closeAllTerminals();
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
      { key: "me", icon: <KeyOutlined />, label: "修改密码" },
      { type: "divider" as const },
      { key: "logout", icon: <LogoutOutlined />, label: "退出登录", danger: true },
    ],
    onClick: ({ key }: { key: string }) => {
      if (key === "me") {
        navigate("/me");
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

  const teamMenu = {
    items: [
      ...teams.map((team) => ({
        key: team.id,
        icon: <NameAvatar name={team.name} size={22} />,
        label: (
          <span className="tt-team-option">
            <span className="tt-team-option-name">{team.name}</span>
            <Typography.Text type="secondary" className="tt-team-option-meta">
              {team.terminalCount} 个终端
            </Typography.Text>
          </span>
        ),
      })),
      ...(teams.length > 0
        ? [{ type: "divider" as const }, { key: "manage", label: "管理团队" }]
        : []),
    ],
    selectable: true,
    selectedKeys: currentTeamId ? [currentTeamId] : [],
    onClick: ({ key }: { key: string }) => {
      if (key === "manage") {
        void navigate("/teams");
        return;
      }
      switchTeam(key);
      void navigate("/");
    },
  };

  const displayName = user.displayName || user.username;

  return (
    <Layout className="tt-shell" style={{ height: "100vh" }}>
      <Sider className="tt-sider" width={236}>
        <div className="tt-sider-inner">
          <div className="tt-sider-brand">
            <AppLogo />
            <div>
              <div className="tt-sider-brand-name">TeamTerminal</div>
              <div className="tt-sider-brand-sub">团队远程终端</div>
            </div>
          </div>

          {teams.length > 0 ? (
            <Dropdown menu={teamMenu} placement="bottomLeft" trigger={["click"]}>
              <button className="tt-team-switcher" type="button">
                <NameAvatar name={currentTeam?.name ?? "?"} size={32} />
                <span className="tt-team-switcher-text">
                  <span className="tt-team-switcher-label">当前团队</span>
                  <span className="tt-team-switcher-name">{currentTeam?.name}</span>
                </span>
                <DownOutlined className="tt-team-switcher-arrow" />
              </button>
            </Dropdown>
          ) : (
            <button
              className="tt-team-switcher"
              onClick={() => void navigate("/teams")}
              type="button"
            >
              <NameAvatar name="?" size={32} />
              <span className="tt-team-switcher-text">
                <span className="tt-team-switcher-label">当前团队</span>
                <span className="tt-team-switcher-name">
                  {teamsLoading ? "加载中…" : "还没有团队，去创建"}
                </span>
              </span>
            </button>
          )}

          <Menu
            items={[
              {
                key: "/",
                icon: <CodeOutlined />,
                label: (
                  <span className="tt-menu-label">
                    终端
                    <OpenTerminalCount />
                  </span>
                ),
              },
              { key: "/teams", icon: <TeamOutlined />, label: "我的团队" },
              {
                key: "/messages",
                icon: <BellOutlined />,
                label: (
                  <span className="tt-menu-label">
                    消息
                    <UnreadMessageCount />
                  </span>
                ),
              },
            ]}
            mode="inline"
            onClick={({ key }) => void navigate(key)}
            selectedKeys={[selectedKey]}
            style={{ flex: 1, borderInlineEnd: "none" }}
            theme="dark"
          />

          <Dropdown menu={userMenu} placement="topLeft" trigger={["click"]}>
            <button className="tt-sider-user" type="button">
              <NameAvatar name={displayName} shape="circle" size={34} />
              <span className="tt-sider-user-text">
                <span className="tt-sider-user-name">{displayName}</span>
                <span className="tt-sider-user-sub">@{user.username}</span>
              </span>
            </button>
          </Dropdown>
        </div>
      </Sider>
      <Layout className="tt-main">
        <TerminalTabs />
        <Content className="tt-content">
          <Outlet />
        </Content>
      </Layout>
    </Layout>
  );
}
