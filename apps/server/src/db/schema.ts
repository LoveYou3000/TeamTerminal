import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

/**
 * 时间戳统一存 ISO 8601 UTC 字符串（按字典序即时间序）。
 * 历史类表（audit_logs、terminal_access）不设外键，账号、团队、终端删除后历史仍然保留。
 */

export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  username: text("username").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  displayName: text("display_name").notNull().default(""),
  isPlatformAdmin: integer("is_platform_admin", { mode: "boolean" }).notNull().default(false),
  disabled: integer("disabled", { mode: "boolean" }).notNull().default(false),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

/** 登录会话。只保存令牌的 SHA-256 哈希。 */
export const authSessions = sqliteTable("auth_sessions", {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  kind: text("kind", { enum: ["web", "client"] }).notNull(),
  expiresAt: text("expires_at").notNull(),
  lastSeenAt: text("last_seen_at").notNull(),
  createdAt: text("created_at").notNull(),
  userAgent: text("user_agent"),
  ip: text("ip"),
});

export const teams = sqliteTable("teams", {
  id: text("id").primaryKey(),
  name: text("name").notNull().unique(),
  description: text("description").notNull().default(""),
  createdById: text("created_by_id"),
  createdAt: text("created_at").notNull(),
});

export const teamMembers = sqliteTable(
  "team_members",
  {
    teamId: text("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role", { enum: ["admin", "member"] }).notNull(),
    joinedAt: text("joined_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.teamId, table.userId] })],
);

/** 终端：一条保存好的连接信息。密码或私钥只以加密后的形式保存。 */
export const terminals = sqliteTable(
  "terminals",
  {
    id: text("id").primaryKey(),
    teamId: text("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    address: text("address").notNull(),
    port: integer("port").notNull(),
    username: text("username").notNull(),
    authKind: text("auth_kind", { enum: ["password", "private_key"] }).notNull(),
    secretEnc: text("secret_enc").notNull(),
    passphraseEnc: text("passphrase_enc"),
    notes: text("notes").notNull().default(""),
    /** 凭据有效期（天）；null 表示不跟踪轮换。 */
    rotationPeriodDays: integer("rotation_period_days"),
    /** 最近一次设置或更换密码 / 私钥的时间。功能上线前创建的终端为 null，按创建时间算。 */
    credentialRotatedAt: text("credential_rotated_at"),
    /** 按有效期算出的到期时间，由 server 在设置或更换凭据时维护；不跟踪时为 null。 */
    credentialExpiresAt: text("credential_expires_at"),
    createdById: text("created_by_id"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    index("terminals_team_idx").on(table.teamId),
    index("terminals_credential_expires_idx").on(table.credentialExpiresAt),
  ],
);

/** 标签按团队隔离。 */
export const tags = sqliteTable(
  "tags",
  {
    id: text("id").primaryKey(),
    teamId: text("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [uniqueIndex("tags_team_name_idx").on(table.teamId, table.name)],
);

export const terminalTags = sqliteTable(
  "terminal_tags",
  {
    terminalId: text("terminal_id")
      .notNull()
      .references(() => terminals.id, { onDelete: "cascade" }),
    tagId: text("tag_id")
      .notNull()
      .references(() => tags.id, { onDelete: "cascade" }),
  },
  (table) => [primaryKey({ columns: [table.terminalId, table.tagId] })],
);

/** 被提升为读写的授权。没有记录即默认只读；管理员和创建者的读写是隐含的，不在这里。 */
export const permissions = sqliteTable(
  "permissions",
  {
    teamId: text("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull(),
    terminalId: text("terminal_id")
      .notNull()
      .references(() => terminals.id, { onDelete: "cascade" }),
    grantedById: text("granted_by_id"),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.teamId, table.userId, table.terminalId] })],
);

/** 连接记录：谁在何时取了哪条终端的连接信息。 */
export const terminalAccess = sqliteTable(
  "terminal_access",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    teamId: text("team_id").notNull(),
    teamName: text("team_name").notNull(),
    /** 终端被删除后置空，记录本身保留。 */
    terminalId: text("terminal_id"),
    terminalName: text("terminal_name").notNull(),
    permission: text("permission", { enum: ["ro", "rw"] }).notNull(),
    clientInfo: text("client_info"),
    ip: text("ip"),
    startedAt: text("started_at").notNull(),
    endedAt: text("ended_at"),
  },
  (table) => [
    index("terminal_access_started_at_idx").on(table.startedAt),
    index("terminal_access_terminal_idx").on(table.terminalId),
  ],
);

/**
 * 凭据轮换记录：谁在何时设置或更换了哪条终端的密码或私钥。
 * 只记元数据，不保存任何凭据内容。和连接记录一样不设外键，终端删除后保留。
 */
export const terminalCredentialRotations = sqliteTable(
  "terminal_credential_rotations",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    teamId: text("team_id").notNull(),
    teamName: text("team_name").notNull(),
    /** 终端被删除后置空，记录本身保留。 */
    terminalId: text("terminal_id"),
    terminalName: text("terminal_name").notNull(),
    /** 这次设置或更换后的认证方式。 */
    authKind: text("auth_kind", { enum: ["password", "private_key"] }).notNull(),
    /** create：新建终端时设置的凭据；rotate：之后的一次更换。 */
    kind: text("kind", { enum: ["create", "rotate"] }).notNull(),
    rotatedAt: text("rotated_at").notNull(),
    /** 这次设置或更换后的有效期（天）和到期时间；没有设置有效期为 null。 */
    periodDays: integer("period_days"),
    expiresAt: text("expires_at"),
  },
  (table) => [
    index("terminal_credential_rotations_terminal_idx").on(table.terminalId),
    index("terminal_credential_rotations_rotated_at_idx").on(table.rotatedAt),
  ],
);

/**
 * 站内信：一条消息对多个收件人，每人一行收件记录（message_recipients）。
 * admin：平台管理员在后台发送，sender_id 是发送人；system：server 自己产生，sender_id 为空。
 */
export const messages = sqliteTable(
  "messages",
  {
    id: text("id").primaryKey(),
    kind: text("kind", { enum: ["admin", "system"] }).notNull(),
    /** 发送人；系统消息为 null。账号目前不会被删除，所以不设外键，和 teams.created_by_id 一样。 */
    senderId: text("sender_id"),
    title: text("title").notNull(),
    /** 纯文本，客户端原样显示（保留换行），不渲染 HTML。 */
    body: text("body").notNull(),
    /** 客户端内的跳转路径，例如 /terminal/<id>，供系统通知带用户去看对应页面；没有则为 null。 */
    link: text("link"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [index("messages_created_at_idx").on(table.createdAt)],
);

/** 收件记录：谁收到了哪条消息、何时已读。用户删除站内信只删自己这一行。 */
export const messageRecipients = sqliteTable(
  "message_recipients",
  {
    messageId: text("message_id")
      .notNull()
      .references(() => messages.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** null 表示未读。 */
    readAt: text("read_at"),
  },
  (table) => [
    primaryKey({ columns: [table.messageId, table.userId] }),
    // 收件箱按用户取，未读数只看 read_at 为空的行。
    index("message_recipients_user_read_idx").on(table.userId, table.readAt),
  ],
);

export const auditLogs = sqliteTable(
  "audit_logs",
  {
    id: text("id").primaryKey(),
    actorId: text("actor_id"),
    action: text("action").notNull(),
    targetType: text("target_type"),
    targetId: text("target_id"),
    /** JSON。 */
    detail: text("detail"),
    ip: text("ip"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    index("audit_logs_created_at_idx").on(table.createdAt),
    index("audit_logs_action_idx").on(table.action),
  ],
);

export type UserRow = typeof users.$inferSelect;
export type AuthSessionRow = typeof authSessions.$inferSelect;
export type TeamRow = typeof teams.$inferSelect;
export type TeamMemberRow = typeof teamMembers.$inferSelect;
export type TerminalRow = typeof terminals.$inferSelect;
export type TagRow = typeof tags.$inferSelect;
export type PermissionRow = typeof permissions.$inferSelect;
export type TerminalAccessRow = typeof terminalAccess.$inferSelect;
export type TerminalCredentialRotationRow = typeof terminalCredentialRotations.$inferSelect;
export type MessageRow = typeof messages.$inferSelect;
export type MessageRecipientRow = typeof messageRecipients.$inferSelect;
export type AuditLogRow = typeof auditLogs.$inferSelect;
