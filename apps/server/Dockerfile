# syntax=docker/dockerfile:1
# server 的 Docker 镜像：先用 Bun 把 server 打成单文件可执行，再放进一个只带 glibc 的精简系统。
#
#   docker build -f apps/server/Dockerfile -t teamterminal-server .
#
# 构建上下文是仓库根目录（打包需要整个 monorepo），忽略规则见根目录的 .dockerignore。

# 与 .github/workflows 里 setup-bun 的 bun-version 保持一致
ARG BUN_VERSION=1.3.14

# ---- 构建阶段 ----
# Bun 交叉打包不需要目标架构的工具链：始终在宿主架构上构建，一次产出 amd64 / arm64 两份，
# 运行阶段再按 TARGETARCH 挑选。只有运行阶段里少量的 RUN 需要 QEMU，重活都在这里原生跑完。
FROM --platform=$BUILDPLATFORM oven/bun:${BUN_VERSION}-slim AS build
WORKDIR /app

# 先只拷依赖声明：源码变动不会让 bun install 这一层失效
COPY package.json bun.lock ./
COPY apps/admin/package.json apps/admin/
COPY apps/client/package.json apps/client/
COPY apps/cli/package.json apps/cli/
COPY apps/server/package.json apps/server/
COPY packages/shared/package.json packages/shared/
COPY packages/ui/package.json packages/ui/
RUN bun install --frozen-lockfile

COPY . .
RUN bun run build:binaries bun-linux-x64 bun-linux-arm64
# Docker 的平台名是 amd64，Bun 的目标名是 x64：补一个硬链接，运行阶段按 TARGETARCH 取
RUN ln dist/teamterminal-server-linux-x64 dist/teamterminal-server-linux-amd64

# ---- 运行阶段 ----
# 单文件可执行基于 glibc，所以用 Debian 而不是 Alpine
FROM debian:bookworm-slim
ARG TARGETARCH
# curl 给下面的 HEALTHCHECK 用
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl \
  && rm -rf /var/lib/apt/lists/* \
  && groupadd --system --gid 10001 teamterminal \
  && useradd --system --uid 10001 --gid teamterminal --home-dir /data --shell /usr/sbin/nologin teamterminal \
  && mkdir -p /data \
  && chown teamterminal:teamterminal /data
COPY --from=build /app/dist/teamterminal-server-linux-${TARGETARCH} /usr/local/bin/teamterminal-server
USER teamterminal

# 配置全部通过环境变量传入（见 README 的「配置项」）。数据目录固定在 /data，挂载卷来持久化。
ENV NODE_ENV=production \
  TT_HOST=0.0.0.0 \
  PORT=3000 \
  TT_DATA_DIR=/data
VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD curl -fsS "http://127.0.0.1:${PORT:-3000}/api/health" > /dev/null || exit 1
ENTRYPOINT ["/usr/local/bin/teamterminal-server"]
