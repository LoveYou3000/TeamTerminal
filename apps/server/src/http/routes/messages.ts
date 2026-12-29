import { messageQuerySchema } from "@tt/shared";
import { Hono } from "hono";
import {
  countUnread,
  listInbox,
  markAllRead,
  markRead,
  removeFromInbox,
} from "../../services/messages";
import type { AppDeps } from "../app";
import type { AppEnv } from "../context";
import { parseQuery } from "../validate";

/**
 * 站内信：每个用户只能看到和操作自己的收件箱。
 * 不是收件人（或已经从收件箱删掉）时，一律按「消息不存在」返回。
 */
export function messageRoutes(deps: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const { db } = deps;

  app.get("/", (c) => {
    const query = parseQuery(messageQuerySchema, c);
    return c.json(listInbox(db, c.get("user").id, query));
  });

  /** 客户端定时轮询这个，用来显示未读徽标。 */
  app.get("/unread-count", (c) => {
    return c.json({ unread: countUnread(db, c.get("user").id) });
  });

  app.post("/read-all", (c) => {
    markAllRead(db, c.get("user").id);
    return c.body(null, 204);
  });

  app.post("/:id/read", (c) => {
    markRead(db, c.get("user").id, c.req.param("id"));
    return c.body(null, 204);
  });

  /** 只从自己的收件箱里删除，其他收件人不受影响。 */
  app.delete("/:id", (c) => {
    removeFromInbox(db, c.get("user").id, c.req.param("id"));
    return c.body(null, 204);
  });

  return app;
}
