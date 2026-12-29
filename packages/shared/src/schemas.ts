import { z } from "zod";
import { ROTATION_PERIOD_MAX_DAYS, ROTATION_PERIOD_MIN_DAYS } from "./rotation";

/** 用户名规则：字母、数字、下划线、点、短横线，2-32 位。 */
export const USERNAME_RE = /^[A-Za-z0-9_.-]{2,32}$/;

const usernameField = z
  .string()
  .regex(USERNAME_RE, "用户名只能包含字母、数字、_ . -，长度 2-32 位");
const nameField = (label: string) =>
  z.string().trim().min(1, `请输入${label}`).max(64, `${label}最多 64 个字符`);
const passwordField = (label: string) =>
  z.string().min(6, `${label}至少 6 位`).max(128, `${label}最多 128 位`);

export const loginSchema = z.object({
  username: z.string().trim().min(1, "请输入用户名").max(32),
  password: z.string().min(1, "请输入密码").max(128),
  client: z.enum(["web", "client"]).default("web"),
});

export const changePasswordSchema = z.object({
  oldPassword: z.string().min(1, "请输入当前密码").max(128),
  newPassword: passwordField("新密码"),
});

export const teamCreateSchema = z.object({
  name: nameField("团队名称"),
  description: z.string().trim().max(255, "描述最多 255 个字符").default(""),
});

export const memberAddSchema = z.object({
  username: z.string().trim().min(1, "请输入用户名").max(32),
});

export const memberRoleSchema = z.object({
  role: z.enum(["admin", "member"]),
});

/** 标签列表：去空白、去重，最多 20 个。 */
export const tagNamesSchema = z
  .array(z.string().trim().max(32, "标签名最多 32 个字符"))
  .max(20, "每条终端最多 20 个标签")
  .transform((names) => [...new Set(names.map((name) => name.trim()).filter(Boolean))]);

/** 凭据有效期：整数天。null 表示不跟踪轮换。 */
export const rotationPeriodDaysSchema = z
  .number({ error: "请输入有效期" })
  .int("有效期必须是整数天")
  .min(ROTATION_PERIOD_MIN_DAYS, `有效期至少 ${ROTATION_PERIOD_MIN_DAYS} 天`)
  .max(ROTATION_PERIOD_MAX_DAYS, `有效期最多 ${ROTATION_PERIOD_MAX_DAYS} 天`);

export const terminalInputSchema = z.object({
  name: nameField("终端名称"),
  address: z
    .string()
    .trim()
    .min(1, "请输入主机地址")
    .max(255, "地址最多 255 个字符")
    .regex(/^\S+$/, "主机地址不能包含空格或协议前缀"),
  port: z
    .number({ error: "请输入端口" })
    .int("端口必须是整数")
    .min(1, "端口范围 1-65535")
    .max(65535, "端口范围 1-65535"),
  username: nameField("登录用户名"),
  authKind: z.enum(["password", "private_key"], { error: "请选择认证方式" }),
  secret: z
    .string()
    .max(64 * 1024, "内容过大")
    .optional(),
  passphrase: z.string().max(1024, "口令最多 1024 个字符").optional(),
  /**
   * 不传表示保持原值（旧版客户端不会带这个字段），传 null 表示取消有效期。
   * 新建时不传等同于 null。
   */
  rotationPeriodDays: rotationPeriodDaysSchema.nullable().optional(),
  tagNames: tagNamesSchema.default([]),
  notes: z.string().trim().max(2000, "备注最多 2000 个字符").default(""),
});

export const grantsSchema = z.object({
  grants: z
    .array(z.object({ userId: z.string().min(1), terminalId: z.string().min(1) }))
    .max(5000, "一次最多提交 5000 条授权"),
});

export const adminUserCreateSchema = z.object({
  username: usernameField,
  password: passwordField("密码"),
  displayName: z.string().trim().max(64, "显示名最多 64 个字符").default(""),
  isPlatformAdmin: z.boolean().default(false),
});

export const adminUserUpdateSchema = z
  .object({
    displayName: z.string().trim().max(64, "显示名最多 64 个字符").optional(),
    isPlatformAdmin: z.boolean().optional(),
    disabled: z.boolean().optional(),
  })
  .refine((value) => Object.values(value).some((field) => field !== undefined), {
    message: "没有需要修改的字段",
  });

export const adminResetPasswordSchema = z.object({
  password: passwordField("密码"),
});

export const adminTeamCreateSchema = z.object({
  name: nameField("团队名称"),
  description: z.string().trim().max(255, "描述最多 255 个字符").default(""),
  ownerUsername: z.string().trim().min(1, "请输入管理员的用户名").max(32),
});

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(20),
});

export const auditLogQuerySchema = paginationSchema.extend({
  action: z.string().trim().max(64).optional(),
  userId: z.string().trim().max(64).optional(),
});

export const terminalAccessQuerySchema = paginationSchema.extend({
  /** true / false / 未传（不过滤）。 */
  open: z
    .enum(["true", "false"])
    .optional()
    .transform((value) => (value === undefined ? undefined : value === "true")),
  userId: z.string().trim().max(64).optional(),
});

export const terminalCredentialQuerySchema = paginationSchema.extend({
  status: z.enum(["all", "due", "expired", "expiring"]).default("all"),
  keyword: z.string().trim().max(64).optional(),
});

/** 平台管理员发站内信。三类收件人可以任意组合，但至少要有一类。 */
export const adminMessageSendSchema = z
  .object({
    title: z.string().trim().min(1, "请输入标题").max(100, "标题最多 100 个字符"),
    body: z.string().trim().min(1, "请输入内容").max(2000, "内容最多 2000 个字符"),
    allUsers: z.boolean().default(false),
    teamIds: z.array(z.string().min(1)).max(200, "一次最多选择 200 个团队").default([]),
    userIds: z.array(z.string().min(1)).max(500, "一次最多选择 500 个用户").default([]),
  })
  .refine((value) => value.allUsers || value.teamIds.length > 0 || value.userIds.length > 0, {
    message: "请选择至少一个收件人",
  });

export const messageQuerySchema = paginationSchema.extend({
  filter: z.enum(["all", "unread"]).default("all"),
});

export type LoginInput = z.infer<typeof loginSchema>;
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;
export type TeamCreateInput = z.infer<typeof teamCreateSchema>;
export type MemberAddInput = z.infer<typeof memberAddSchema>;
export type MemberRoleInput = z.infer<typeof memberRoleSchema>;
export type TerminalInput = z.infer<typeof terminalInputSchema>;
export type GrantsInput = z.infer<typeof grantsSchema>;
export type AdminUserCreateInput = z.infer<typeof adminUserCreateSchema>;
export type AdminUserUpdateInput = z.infer<typeof adminUserUpdateSchema>;
export type AdminResetPasswordInput = z.infer<typeof adminResetPasswordSchema>;
export type AdminTeamCreateInput = z.infer<typeof adminTeamCreateSchema>;
export type AuditLogQueryInput = z.infer<typeof auditLogQuerySchema>;
export type TerminalAccessQueryInput = z.infer<typeof terminalAccessQuerySchema>;
export type TerminalCredentialQueryInput = z.infer<typeof terminalCredentialQuerySchema>;
export type AdminMessageSendInput = z.infer<typeof adminMessageSendSchema>;
export type MessageQueryInput = z.infer<typeof messageQuerySchema>;

/** 把 zod 的错误整理成可读的文案列表。 */
export function collectZodIssues(error: z.ZodError): string[] {
  return error.issues.map((issue) => {
    const path = issue.path.map(String).join(".");
    return path ? `${path}: ${issue.message}` : issue.message;
  });
}
