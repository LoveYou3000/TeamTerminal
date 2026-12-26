import { describe, expect, test } from "bun:test";
import { ADMIN_PASSWORD, useTestServer } from "./helpers";

interface ErrorBody {
  error: { code: string; message: string };
}

interface UserBody {
  user: { id: string; username: string; isPlatformAdmin: boolean; disabled: boolean };
}

const getServer = useTestServer();

describe("认证", () => {
  test("未登录访问受保护接口返回 401", async () => {
    const { status, body } = await getServer().get<ErrorBody>("/api/auth/me");
    expect(status).toBe(401);
    expect(body.error.code).toBe("UNAUTHORIZED");
  });

  test("client 登录返回 token，响应里不含密码哈希", async () => {
    const server = getServer();
    const token = await server.loginClient("admin", ADMIN_PASSWORD);
    expect(token.length).toBeGreaterThan(20);

    const { status, body } = await server.get<UserBody>("/api/auth/me", { token });
    expect(status).toBe(200);
    expect(body.user.username).toBe("admin");
    expect(body.user.isPlatformAdmin).toBe(true);
    expect(JSON.stringify(body)).not.toContain("passwordHash");
  });

  test("web 登录只设置 httpOnly cookie，不返回 token", async () => {
    const response = await getServer().fetch("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ username: "admin", password: ADMIN_PASSWORD, client: "web" }),
    });
    expect(response.status).toBe(200);
    const setCookie = response.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("tt_session=");
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Lax");
    expect(JSON.stringify(await response.json())).not.toContain("token");
  });

  test("cookie 发起的写请求必须带自定义头（防 CSRF）", async () => {
    const server = getServer();
    const cookie = await server.loginWeb("admin", ADMIN_PASSWORD);
    const response = await server.fetch("/api/auth/logout", {
      method: "POST",
      headers: { Cookie: cookie },
    });
    expect(response.status).toBe(403);
    expect(((await response.json()) as ErrorBody).error.code).toBe("CSRF_REJECTED");
  });

  test("密码错误返回 401，连续失败后被限流", async () => {
    const server = getServer();
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const { status } = await server.post("/api/auth/login", {
        username: "nobody",
        password: "wrong",
      });
      expect(status).toBe(401);
    }
    const blocked = await server.post<ErrorBody>("/api/auth/login", {
      username: "nobody",
      password: "wrong",
    });
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe("RATE_LIMITED");
  });

  test("退出登录后 token 失效", async () => {
    const server = getServer();
    const token = await server.loginClient("admin", ADMIN_PASSWORD);
    expect((await server.post("/api/auth/logout", undefined, { token })).status).toBe(204);
    expect((await server.get("/api/auth/me", { token })).status).toBe(401);
  });

  test("修改密码：旧密码错误被拒；成功后其他会话失效、当前会话保留", async () => {
    const server = getServer();
    const current = await server.loginClient("admin", ADMIN_PASSWORD);
    const other = await server.loginClient("admin", ADMIN_PASSWORD);

    const wrong = await server.post<ErrorBody>(
      "/api/auth/change-password",
      { oldPassword: "not-the-password", newPassword: "new-password-1" },
      { token: current },
    );
    expect(wrong.status).toBe(400);

    const changed = await server.post(
      "/api/auth/change-password",
      { oldPassword: ADMIN_PASSWORD, newPassword: "new-password-1" },
      { token: current },
    );
    expect(changed.status).toBe(204);

    expect((await server.get("/api/auth/me", { token: other })).status).toBe(401);
    expect((await server.get("/api/auth/me", { token: current })).status).toBe(200);
    expect(
      (await server.post("/api/auth/login", { username: "admin", password: ADMIN_PASSWORD }))
        .status,
    ).toBe(401);
    expect(
      (await server.post("/api/auth/login", { username: "admin", password: "new-password-1" }))
        .status,
    ).toBe(200);
  });

  test("被禁用的用户无法登录，已登录的会话也被拒绝", async () => {
    const server = getServer();
    const admin = await server.loginClient("admin", "new-password-1");
    const created = await server.post<{ user: { id: string } }>(
      "/api/admin/users",
      { username: "dave", password: "dave-pw-123" },
      { token: admin },
    );
    expect(created.status).toBe(201);
    const dave = {
      userId: created.body.user.id,
      token: await server.loginClient("dave", "dave-pw-123"),
    };

    const disabled = await server.patch(
      `/api/admin/users/${dave.userId}`,
      { disabled: true },
      { token: admin },
    );
    expect(disabled.status).toBe(200);

    const rejected = await server.post<ErrorBody>("/api/auth/login", {
      username: "dave",
      password: "dave-pw-123",
      client: "client",
    });
    expect(rejected.status).toBe(403);
    expect(rejected.body.error.code).toBe("USER_DISABLED");

    // 禁用时该用户的会话已被清除，所以是 401
    expect((await server.get("/api/auth/me", { token: dave.token })).status).toBe(401);
  });
});
