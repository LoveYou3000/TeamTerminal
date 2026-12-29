/** 终端权限：只读（可查看、可连接，不能修改）或读写（另外可以修改连接信息）。 */
export type PermissionLevel = "ro" | "rw";

export type TeamRole = "admin" | "member";

export type TerminalAuthKind = "password" | "private_key";

/** 按凭据到期状态筛选：due = 已过期或即将到期。 */
export type CredentialStatusFilter = "all" | "due" | "expiring" | "expired";

/** 凭据轮换记录的类型：新建终端时设置的凭据，或之后的一次更换。 */
export type CredentialRotationKind = "create" | "rotate";

/** 登录类型：admin 后台用 cookie，client 用 Bearer 令牌。 */
export type ClientKind = "web" | "client";

export interface UserPublic {
  id: string;
  username: string;
  displayName: string;
  isPlatformAdmin: boolean;
  disabled: boolean;
  createdAt: string;
}

export interface Team {
  id: string;
  name: string;
  description: string;
  myRole: TeamRole;
  memberCount: number;
  terminalCount: number;
  createdAt: string;
}

export interface TeamMember {
  userId: string;
  username: string;
  displayName: string;
  isPlatformAdmin: boolean;
  role: TeamRole;
  joinedAt: string;
}

export interface Tag {
  id: string;
  name: string;
}

export interface TerminalUserRef {
  id: string;
  username: string;
  displayName: string;
}

/** 终端：一条保存好的连接信息。响应中永远不包含密码或私钥。 */
export interface Terminal {
  id: string;
  teamId: string;
  name: string;
  address: string;
  port: number;
  username: string;
  authKind: TerminalAuthKind;
  notes: string;
  /** 凭据有效期（天）；null 表示不跟踪轮换。 */
  rotationPeriodDays: number | null;
  /** 最近一次设置或更换密码 / 私钥的时间。 */
  credentialRotatedAt: string;
  /** 按有效期算出的到期时间；不跟踪时为 null。 */
  credentialExpiresAt: string | null;
  tags: Tag[];
  createdBy: TerminalUserRef;
  myPermission: PermissionLevel;
  canDelete: boolean;
  createdAt: string;
  updatedAt: string;
}

/** 连接时下发给 client 的完整连接信息。 */
export interface TerminalCredential {
  accessId: string;
  terminalId: string;
  address: string;
  port: number;
  username: string;
  authKind: TerminalAuthKind;
  secret: string;
  passphrase: string | null;
}

export interface PermissionMatrix {
  terminals: { id: string; name: string }[];
  members: {
    userId: string;
    username: string;
    displayName: string;
    role: TeamRole;
  }[];
  /** 被提升为读写的 (userId, terminalId) 组合。其余成员默认只读。 */
  grants: { userId: string; terminalId: string }[];
}

export interface AuditLog {
  id: string;
  actorId: string | null;
  actorUsername: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  detail: string | null;
  ip: string | null;
  createdAt: string;
}

/** 连接记录：谁在何时取了哪条终端的连接信息。 */
export interface TerminalAccess {
  id: string;
  userId: string;
  username: string;
  displayName: string;
  teamId: string;
  teamName: string;
  terminalId: string | null;
  terminalName: string;
  clientInfo: string | null;
  ip: string | null;
  startedAt: string;
  endedAt: string | null;
}

/** 凭据轮换记录：谁在何时设置或更换了哪条终端的密码或私钥。不含任何凭据内容。 */
export interface CredentialRotation {
  id: string;
  /** 终端被删除后为 null，记录保留。 */
  terminalId: string | null;
  terminalName: string;
  teamId: string;
  teamName: string;
  userId: string;
  username: string;
  displayName: string;
  /** 这次设置或更换后的认证方式。 */
  authKind: TerminalAuthKind;
  kind: CredentialRotationKind;
  rotatedAt: string;
  /** 这次设置或更换后的有效期（天）。 */
  periodDays: number | null;
  /** 这次设置或更换后的到期时间。 */
  expiresAt: string | null;
}

/** 后台视角：一条设置了有效期的终端的凭据状态。 */
export interface AdminTerminalCredential {
  terminalId: string;
  terminalName: string;
  address: string;
  port: number;
  teamId: string;
  teamName: string;
  authKind: TerminalAuthKind;
  /** 终端创建人；账号已删除时为 null。 */
  creator: TerminalUserRef | null;
  rotationPeriodDays: number;
  credentialRotatedAt: string;
  credentialExpiresAt: string;
}

export interface AdminTeam {
  id: string;
  name: string;
  description: string;
  admins: TerminalUserRef[];
  memberCount: number;
  terminalCount: number;
  createdAt: string;
}

export interface AdminStats {
  users: number;
  teams: number;
  terminals: number;
  activeAccess: number;
  /** 已经过期的终端凭据数。 */
  expiredCredentials: number;
  /** 尚未过期、但已经进入提醒期的终端凭据数。 */
  expiringCredentials: number;
}

export interface Paged<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface Health {
  ok: true;
  name: string;
  version: string;
}

export interface AuditLogQuery {
  page?: number;
  pageSize?: number;
  action?: string;
  userId?: string;
}

export interface TerminalAccessQuery {
  page?: number;
  pageSize?: number;
  /** 只看尚未上报结束的连接。 */
  open?: boolean;
  userId?: string;
}

export interface TerminalCredentialQuery {
  page?: number;
  pageSize?: number;
  /** 默认 all：全部设置了有效期的终端。 */
  status?: CredentialStatusFilter;
  /** 按终端名称、地址模糊匹配。 */
  keyword?: string;
}

export interface CredentialRotationQuery {
  page?: number;
  pageSize?: number;
}

// ---------- 站内信 ----------

/** 站内信类型：admin 是平台管理员在后台发的，system 是 server 自己产生的。 */
export type MessageKind = "admin" | "system";

/** 按已读状态筛选收件箱。 */
export type MessageFilter = "all" | "unread";

/** 收件箱里的一条站内信（以当前用户的视角）。 */
export interface Message {
  id: string;
  kind: MessageKind;
  title: string;
  /** 纯文本，保留换行。 */
  body: string;
  /** 客户端内的跳转路径（例如 /terminal/<id>）；没有则为 null。 */
  link: string | null;
  /** 发送人；系统消息为 null。 */
  sender: TerminalUserRef | null;
  createdAt: string;
  /** 阅读时间；未读为 null。 */
  readAt: string | null;
}

/** 后台视角的一条站内信（已发列表）。 */
export interface AdminMessage {
  id: string;
  kind: MessageKind;
  title: string;
  body: string;
  link: string | null;
  sender: TerminalUserRef | null;
  /** 仍在收件箱里的收件人数；收件人删除后减少。 */
  recipientCount: number;
  readCount: number;
  createdAt: string;
}

export interface AdminMessageRecipient {
  userId: string;
  username: string;
  displayName: string;
  readAt: string | null;
}

/** 只有分页参数的列表查询。 */
export interface PageQuery {
  page?: number;
  pageSize?: number;
}

export interface MessageQuery extends PageQuery {
  /** 默认 all：全部；unread：只看未读。 */
  filter?: MessageFilter;
}
