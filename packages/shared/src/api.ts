import type {
  AdminMessageSendInput,
  AdminResetPasswordInput,
  AdminTeamCreateInput,
  AdminUserCreateInput,
  AdminUserUpdateInput,
  ChangePasswordInput,
  GrantsInput,
  LoginInput,
  TeamCreateInput,
  TerminalInput,
} from "./schemas";
import type {
  AdminMessage,
  AdminMessageRecipient,
  AdminStats,
  AdminTeam,
  AdminTerminalCredential,
  AuditLog,
  AuditLogQuery,
  CredentialRotation,
  CredentialRotationQuery,
  Health,
  Message,
  MessageQuery,
  Paged,
  PageQuery,
  PermissionMatrix,
  Team,
  TeamMember,
  Terminal,
  TerminalAccess,
  TerminalAccessQuery,
  TerminalCredential,
  TerminalCredentialQuery,
  UserPublic,
} from "./types";

export interface LoginResponse {
  user: UserPublic;
  /** 仅 client 登录时返回。 */
  token?: string;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export interface ApiClientOptions {
  baseUrl: string;
  /** 返回 Bearer 令牌（client 端使用）。 */
  getToken?: () => string | null | undefined | Promise<string | null | undefined>;
  /** 是否携带 cookie（admin 端使用）。 */
  useCookies?: boolean;
  /** 写入连接记录的客户端描述，例如 "TeamTerminal Client 0.1.4 (macOS)"。 */
  clientInfo?: string;
  /** 自定义请求函数（例如加 keepalive）。 */
  fetch?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
  /** 收到 401 时触发（登录接口除外）。 */
  onUnauthorized?: () => void;
}

type Query = object;

function buildQuery(query?: Query): string {
  if (!query) {
    return "";
  }
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== "") {
      params.set(key, String(value));
    }
  }
  const text = params.toString();
  return text ? `?${text}` : "";
}

/** 本机地址默认走 http，其余默认走 https；用户写了协议则以用户为准。 */
export function normalizeBaseUrl(input: string): string {
  let url = input.trim();
  if (!url) {
    throw new Error("请输入服务器地址");
  }
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) {
    const host = url.split("/")[0]?.split("@").pop()?.split(":")[0] ?? "";
    const isLocal =
      host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host.endsWith(".local");
    url = `${isLocal ? "http" : "https"}://${url}`;
  }
  const parsed = new URL(url);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("服务器地址必须以 http:// 或 https:// 开头");
  }
  return url.replace(/\/+$/, "");
}

interface ErrorBody {
  error?: { code?: string; message?: string; details?: unknown };
}

export interface ApiClient {
  health(): Promise<Health>;

  login(body: LoginInput): Promise<LoginResponse>;
  logout(): Promise<void>;
  me(): Promise<{ user: UserPublic }>;
  changePassword(body: ChangePasswordInput): Promise<void>;

  listTeams(): Promise<{ teams: Team[] }>;
  createTeam(body: TeamCreateInput): Promise<{ team: Team }>;
  getTeam(teamId: string): Promise<{ team: Team }>;
  listMembers(teamId: string): Promise<{ members: TeamMember[] }>;
  addMember(teamId: string, username: string): Promise<{ member: TeamMember }>;
  updateMemberRole(
    teamId: string,
    userId: string,
    role: TeamMember["role"],
  ): Promise<{ member: TeamMember }>;
  removeMember(teamId: string, userId: string): Promise<void>;

  listTerminals(teamId: string): Promise<{ terminals: Terminal[] }>;
  createTerminal(teamId: string, body: TerminalInput): Promise<{ terminal: Terminal }>;
  getTerminal(terminalId: string): Promise<{ terminal: Terminal }>;
  updateTerminal(terminalId: string, body: TerminalInput): Promise<{ terminal: Terminal }>;
  deleteTerminal(terminalId: string): Promise<void>;
  /** 取连接信息（含密码或私钥），server 会记一条连接记录。 */
  getTerminalCredential(terminalId: string): Promise<{ credential: TerminalCredential }>;
  endTerminalAccess(accessId: string): Promise<void>;
  /** 终端的凭据轮换记录，新的在前。 */
  listTerminalRotations(terminalId: string): Promise<{ rotations: CredentialRotation[] }>;

  getPermissionMatrix(teamId: string): Promise<{ matrix: PermissionMatrix }>;
  setPermissionMatrix(teamId: string, body: GrantsInput): Promise<{ matrix: PermissionMatrix }>;

  /** 我的收件箱，新的在前。 */
  listMessages(query?: MessageQuery): Promise<Paged<Message>>;
  getUnreadMessageCount(): Promise<{ unread: number }>;
  markMessageRead(messageId: string): Promise<void>;
  markAllMessagesRead(): Promise<void>;
  /** 从自己的收件箱里删除；其他收件人不受影响。 */
  deleteMessage(messageId: string): Promise<void>;

  adminStats(): Promise<AdminStats>;
  adminListUsers(): Promise<{ users: UserPublic[] }>;
  adminCreateUser(body: AdminUserCreateInput): Promise<{ user: UserPublic }>;
  adminUpdateUser(userId: string, body: AdminUserUpdateInput): Promise<{ user: UserPublic }>;
  adminResetPassword(userId: string, body: AdminResetPasswordInput): Promise<void>;
  adminListTeams(): Promise<{ teams: AdminTeam[] }>;
  adminCreateTeam(body: AdminTeamCreateInput): Promise<{ team: AdminTeam }>;
  adminDeleteTeam(teamId: string): Promise<void>;
  adminListAuditLogs(query?: AuditLogQuery): Promise<Paged<AuditLog>>;
  adminListTerminalAccess(query?: TerminalAccessQuery): Promise<Paged<TerminalAccess>>;
  adminListTerminalCredentials(
    query?: TerminalCredentialQuery,
  ): Promise<Paged<AdminTerminalCredential>>;
  adminListCredentialRotations(query?: CredentialRotationQuery): Promise<Paged<CredentialRotation>>;
  adminSendMessage(body: AdminMessageSendInput): Promise<{ message: AdminMessage }>;
  /** 所有管理员发出的站内信，新的在前。 */
  adminListMessages(query?: PageQuery): Promise<Paged<AdminMessage>>;
  adminListMessageRecipients(
    messageId: string,
    query?: PageQuery,
  ): Promise<Paged<AdminMessageRecipient>>;
}

export function createApiClient(options: ApiClientOptions): ApiClient {
  const baseUrl = options.baseUrl.replace(/\/+$/, "");

  async function request<T>(
    method: string,
    path: string,
    body?: unknown,
    query?: Query,
  ): Promise<T> {
    const headers: Record<string, string> = { Accept: "application/json" };
    const token = await options.getToken?.();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    if (options.clientInfo) {
      headers["X-TT-Client"] = options.clientInfo;
    }
    // cookie 登录时带上自定义头：跨站请求无法伪造它，server 据此防 CSRF。
    if (options.useCookies) {
      headers["X-TT-Web"] = "1";
    }
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
    }

    const doFetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    let response: Response;
    try {
      response = await doFetch(`${baseUrl}/api${path}${buildQuery(query)}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        credentials: options.useCookies ? "same-origin" : "omit",
      });
    } catch (error) {
      throw new ApiError(
        0,
        "NETWORK_ERROR",
        `无法连接服务器：${error instanceof Error ? error.message : String(error)}`,
      );
    }

    if (response.status === 204) {
      return undefined as T;
    }

    const text = await response.text();
    let data: unknown = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = null;
      }
    }

    if (!response.ok) {
      const body = (data ?? {}) as ErrorBody;
      const code = body.error?.code ?? "UNKNOWN";
      const message = body.error?.message ?? `请求失败（HTTP ${response.status}）`;
      if (response.status === 401 && path !== "/auth/login") {
        options.onUnauthorized?.();
      }
      throw new ApiError(response.status, code, message, body.error?.details);
    }
    return data as T;
  }

  const get = <T>(path: string, query?: Query) => request<T>("GET", path, undefined, query);
  const post = <T>(path: string, body?: unknown, query?: Query) =>
    request<T>("POST", path, body, query);
  const patch = <T>(path: string, body?: unknown) => request<T>("PATCH", path, body);
  const put = <T>(path: string, body?: unknown) => request<T>("PUT", path, body);
  const del = <T>(path: string, query?: Query) => request<T>("DELETE", path, undefined, query);

  return {
    health: () => get<Health>("/health", undefined),

    login: (body: LoginInput) => post<LoginResponse>("/auth/login", body),
    logout: () => post<void>("/auth/logout"),
    me: () => get<{ user: UserPublic }>("/auth/me"),
    changePassword: (body: ChangePasswordInput) => post<void>("/auth/change-password", body),

    listTeams: () => get<{ teams: Team[] }>("/teams"),
    createTeam: (body: TeamCreateInput) => post<{ team: Team }>("/teams", body),
    getTeam: (teamId: string) => get<{ team: Team }>(`/teams/${teamId}`),
    listMembers: (teamId: string) => get<{ members: TeamMember[] }>(`/teams/${teamId}/members`),
    addMember: (teamId: string, username: string) =>
      post<{ member: TeamMember }>(`/teams/${teamId}/members`, { username }),
    updateMemberRole: (teamId: string, userId: string, role: TeamMember["role"]) =>
      patch<{ member: TeamMember }>(`/teams/${teamId}/members/${userId}`, { role }),
    removeMember: (teamId: string, userId: string) =>
      del<void>(`/teams/${teamId}/members/${userId}`),

    listTerminals: (teamId: string) => get<{ terminals: Terminal[] }>(`/teams/${teamId}/terminals`),
    createTerminal: (teamId: string, body: TerminalInput) =>
      post<{ terminal: Terminal }>(`/teams/${teamId}/terminals`, body),
    getTerminal: (terminalId: string) => get<{ terminal: Terminal }>(`/terminals/${terminalId}`),
    updateTerminal: (terminalId: string, body: TerminalInput) =>
      patch<{ terminal: Terminal }>(`/terminals/${terminalId}`, body),
    deleteTerminal: (terminalId: string) => del<void>(`/terminals/${terminalId}`),
    getTerminalCredential: (terminalId: string) =>
      post<{ credential: TerminalCredential }>(`/terminals/${terminalId}/credential`),
    endTerminalAccess: (accessId: string) => post<void>(`/terminal-access/${accessId}/end`),
    listTerminalRotations: (terminalId: string) =>
      get<{ rotations: CredentialRotation[] }>(`/terminals/${terminalId}/rotations`),

    getPermissionMatrix: (teamId: string) =>
      get<{ matrix: PermissionMatrix }>(`/teams/${teamId}/permissions`),
    setPermissionMatrix: (teamId: string, body: GrantsInput) =>
      put<{ matrix: PermissionMatrix }>(`/teams/${teamId}/permissions`, body),

    listMessages: (query?: MessageQuery) => get<Paged<Message>>("/messages", query),
    getUnreadMessageCount: () => get<{ unread: number }>("/messages/unread-count"),
    markMessageRead: (messageId: string) => post<void>(`/messages/${messageId}/read`),
    markAllMessagesRead: () => post<void>("/messages/read-all"),
    deleteMessage: (messageId: string) => del<void>(`/messages/${messageId}`),

    adminStats: () => get<AdminStats>("/admin/stats"),
    adminListUsers: () => get<{ users: UserPublic[] }>("/admin/users"),
    adminCreateUser: (body: AdminUserCreateInput) =>
      post<{ user: UserPublic }>("/admin/users", body),
    adminUpdateUser: (userId: string, body: AdminUserUpdateInput) =>
      patch<{ user: UserPublic }>(`/admin/users/${userId}`, body),
    adminResetPassword: (userId: string, body: AdminResetPasswordInput) =>
      post<void>(`/admin/users/${userId}/reset-password`, body),
    adminListTeams: () => get<{ teams: AdminTeam[] }>("/admin/teams"),
    adminCreateTeam: (body: AdminTeamCreateInput) =>
      post<{ team: AdminTeam }>("/admin/teams", body),
    adminDeleteTeam: (teamId: string) => del<void>(`/admin/teams/${teamId}`),
    adminListAuditLogs: (query?: AuditLogQuery) => get<Paged<AuditLog>>("/admin/audit-logs", query),
    adminListTerminalAccess: (query?: TerminalAccessQuery) =>
      get<Paged<TerminalAccess>>("/admin/terminal-access", query),
    adminListTerminalCredentials: (query?: TerminalCredentialQuery) =>
      get<Paged<AdminTerminalCredential>>("/admin/terminal-credentials", query),
    adminListCredentialRotations: (query?: CredentialRotationQuery) =>
      get<Paged<CredentialRotation>>("/admin/credential-rotations", query),
    adminSendMessage: (body: AdminMessageSendInput) =>
      post<{ message: AdminMessage }>("/admin/messages", body),
    adminListMessages: (query?: PageQuery) => get<Paged<AdminMessage>>("/admin/messages", query),
    adminListMessageRecipients: (messageId: string, query?: PageQuery) =>
      get<Paged<AdminMessageRecipient>>(`/admin/messages/${messageId}/recipients`, query),
  };
}
