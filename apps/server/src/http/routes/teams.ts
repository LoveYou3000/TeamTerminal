import { grantsSchema, memberAddSchema, memberRoleSchema, teamCreateSchema } from "@tt/shared";
import { Hono } from "hono";
import {
  addMember,
  changeMemberRole,
  createTeam,
  getPermissionMatrix,
  getTeamForUser,
  listMembers,
  listMyTeams,
  removeMember,
  requireTeamAdmin,
  setPermissionGrants,
  toMember,
} from "../../services/teams";
import type { AppDeps } from "../app";
import type { AppEnv } from "../context";
import { parseBody } from "../validate";

/** 团队与成员。终端相关接口在 terminals.ts。 */
export function teamRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const { db, audit } = deps;

  app.get("/", (c) => {
    return c.json({ teams: listMyTeams(db, c.get("user").id) });
  });

  /** 任何用户都可以创建团队，创建者即团队管理员。 */
  app.post("/", async (c) => {
    const user = c.get("user");
    const input = await parseBody(teamCreateSchema, c);
    const row = createTeam(db, { ...input, userId: user.id });
    audit({
      actorId: user.id,
      action: "team.create",
      targetType: "team",
      targetId: row.id,
      detail: { name: row.name },
      ip: c.get("ip"),
    });
    return c.json({ team: getTeamForUser(db, row.id, user.id) }, 201);
  });

  app.get("/:id", (c) => {
    return c.json({ team: getTeamForUser(db, c.req.param("id"), c.get("user").id) });
  });

  app.get("/:id/members", (c) => {
    const teamId = c.req.param("id");
    requireTeamAdmin(db, teamId, c.get("user").id);
    return c.json({ members: listMembers(db, teamId).map(toMember) });
  });

  app.post("/:id/members", async (c) => {
    const user = c.get("user");
    const teamId = c.req.param("id");
    requireTeamAdmin(db, teamId, user.id);
    const input = await parseBody(memberAddSchema, c);
    const member = addMember(db, { teamId, username: input.username });
    audit({
      actorId: user.id,
      action: "team.member_add",
      targetType: "team",
      targetId: teamId,
      detail: { username: member.user.username },
      ip: c.get("ip"),
    });
    return c.json({ member: toMember(member) }, 201);
  });

  app.patch("/:id/members/:userId", async (c) => {
    const user = c.get("user");
    const teamId = c.req.param("id");
    const userId = c.req.param("userId");
    requireTeamAdmin(db, teamId, user.id);
    const input = await parseBody(memberRoleSchema, c);
    const member = changeMemberRole(db, { teamId, userId, role: input.role });
    audit({
      actorId: user.id,
      action: "team.member_role_change",
      targetType: "team",
      targetId: teamId,
      detail: { username: member.user.username, role: input.role },
      ip: c.get("ip"),
    });
    return c.json({ member: toMember(member) });
  });

  app.delete("/:id/members/:userId", (c) => {
    const user = c.get("user");
    const teamId = c.req.param("id");
    const userId = c.req.param("userId");
    requireTeamAdmin(db, teamId, user.id);
    const member = removeMember(db, { teamId, userId });
    audit({
      actorId: user.id,
      action: "team.member_remove",
      targetType: "team",
      targetId: teamId,
      detail: { username: member.user.username },
      ip: c.get("ip"),
    });
    return c.body(null, 204);
  });

  app.get("/:id/permissions", (c) => {
    const teamId = c.req.param("id");
    requireTeamAdmin(db, teamId, c.get("user").id);
    const { createdBy: _createdBy, ...matrix } = getPermissionMatrix(db, teamId);
    return c.json({ matrix });
  });

  /** 提交完整的授权集合（被提升为读写的「成员 + 终端」）。 */
  app.put("/:id/permissions", async (c) => {
    const user = c.get("user");
    const teamId = c.req.param("id");
    requireTeamAdmin(db, teamId, user.id);
    const input = await parseBody(grantsSchema, c);
    const change = setPermissionGrants(db, { teamId, grants: input.grants, actorId: user.id });
    if (change.added.length > 0 || change.removed.length > 0) {
      audit({
        actorId: user.id,
        action: "team.permission_change",
        targetType: "team",
        targetId: teamId,
        detail: change,
        ip: c.get("ip"),
      });
    }
    const { createdBy: _createdBy, ...matrix } = getPermissionMatrix(db, teamId);
    return c.json({ matrix });
  });

  return app;
}
