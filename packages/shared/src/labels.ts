export const PERMISSION_LABELS = {
  ro: "只读",
  rw: "读写",
} as const;

export const TEAM_ROLE_LABELS = {
  admin: "管理员",
  member: "成员",
} as const;

export const TERMINAL_AUTH_KIND_LABELS = {
  password: "密码",
  private_key: "私钥",
} as const;

/** 凭据到期状态的筛选项文案（client 的列表筛选和 admin 共用）。 */
export const CREDENTIAL_FILTER_LABELS = {
  all: "全部",
  due: "需要轮换",
  expiring: "即将到期",
  expired: "已过期",
} as const;

/** 站内信类型文案（client 收件箱和 admin 已发列表共用）。 */
export const MESSAGE_KIND_LABELS = {
  admin: "管理员通知",
  system: "系统通知",
} as const;

/** 审计动作名（server 写入，admin 界面用于筛选和显示）。 */
export const AUDIT_ACTION_LABELS: Record<string, string> = {
  "user.login": "登录",
  "user.login_failed": "登录失败",
  "user.logout": "退出登录",
  "user.change_password": "修改密码",
  "terminal.credential_access": "获取终端连接信息",
  "team.create": "创建团队",
  "team.delete": "删除团队",
  "team.member_add": "添加成员",
  "team.member_remove": "移除成员",
  "team.member_role_change": "变更成员角色",
  "team.permission_change": "变更终端权限",
  "terminal.create": "新建终端",
  "terminal.update": "修改终端",
  "terminal.delete": "删除终端",
  "admin.user_create": "新建用户",
  "admin.user_update": "修改用户",
  "admin.user_reset_password": "重置密码",
  "admin.team_create": "新建团队",
  "admin.team_delete": "删除团队",
  "admin.message_send": "发送站内信",
};

export function formatDuration(ms: number): string {
  if (ms < 0 || Number.isNaN(ms)) {
    return "-";
  }
  const seconds = Math.floor(ms / 1000);
  if (seconds < 60) {
    return `${seconds} 秒`;
  }
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) {
    return `${minutes} 分 ${seconds % 60} 秒`;
  }
  const hours = Math.floor(minutes / 60);
  return `${hours} 小时 ${minutes % 60} 分`;
}
