/** 终端权限：只读（可查看、可连接，不能修改）或读写（另外可以修改连接信息）。 */
export type PermissionLevel = "ro" | "rw";

export type TeamRole = "admin" | "member";

export type TerminalAuthKind = "password" | "private_key";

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
