/** 会话相关命令：login / logout / whoami。 */

import { describeUser } from "../context";
import { ask } from "../terminal/prompt";
import type { Command } from "./types";
import { CliError, UsageError } from "./types";

export const loginCommand: Command = {
  name: "login",
  usage: "[用户名]",
  description: "登录；密码会提示输入，不回显",
  details: "不带用户名时会先问用户名。登录态保存在本机配置目录，下次运行不用重新登录。",
  requiresLogin: false,
  async run(args, ctx) {
    if (args.length > 1) {
      throw new UsageError("login 最多带一个参数（用户名）");
    }
    if (!ctx.prompt) {
      throw new CliError("login 需要在终端里运行，以便输入密码");
    }
    let username = args[0] ?? "";
    if (!username) {
      username = await ask(ctx.prompt, "用户名：");
    }
    if (!username) {
      throw new CliError("用户名不能为空");
    }
    const password = await ask(ctx.prompt, "密码：", { hidden: true });
    if (!password) {
      throw new CliError("密码不能为空");
    }
    const { user, token } = await ctx.api.login({ username, password, client: "client" });
    if (!token) {
      throw new CliError("服务器没有返回登录令牌");
    }
    await ctx.signIn(user, token);
    ctx.io.out(`登录成功：${describeUser(user)}\n`);
    return 0;
  },
};

export const logoutCommand: Command = {
  name: "logout",
  usage: "",
  description: "退出登录，清掉本机保存的登录态",
  requiresLogin: false,
  async run(args, ctx) {
    if (args.length > 0) {
      throw new UsageError("logout 不带参数");
    }
    if (!ctx.session) {
      ctx.io.out("当前未登录\n");
      return 0;
    }
    try {
      await ctx.api.logout();
    } catch {
      // 服务端登出失败不影响本地：令牌迟早会过期
    }
    await ctx.signOut();
    ctx.io.out("已退出登录\n");
    return 0;
  },
};

export const whoamiCommand: Command = {
  name: "whoami",
  usage: "",
  description: "当前登录的用户、服务器和所在团队",
  requiresLogin: true,
  async run(args, ctx) {
    if (args.length > 0) {
      throw new UsageError("whoami 不带参数");
    }
    // 顺带验证令牌还有效
    const [{ user }, { teams }] = await Promise.all([ctx.api.me(), ctx.api.listTeams()]);
    const admin = user.isPlatformAdmin ? "（平台管理员）" : "";
    ctx.io.out(`服务器：${ctx.serverUrl}\n`);
    ctx.io.out(`用户：${describeUser(user)}${admin}\n`);
    if (teams.length === 0) {
      ctx.io.out("团队：还没有加入任何团队\n");
      return 0;
    }
    ctx.io.out("团队：\n");
    for (const team of teams) {
      const role = team.myRole === "admin" ? "管理员" : "成员";
      ctx.io.out(`  ${team.name}  ${role}  ${team.terminalCount} 台终端\n`);
    }
    return 0;
  },
};
