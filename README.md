# TeamTerminal

团队用的远程 Linux 终端管理器。把 SSH 连接信息（地址、账号、密码或私钥、标签）集中保存在服务器上，按团队和成员分配权限，成员用桌面客户端或 `team-terminal` 命令行一键连接。

- **集中保存，按需取用**：连接信息保存在 server，密码和私钥以 AES-256-GCM 加密落库。
- **团队与权限**：每个人都能建团队，团队管理员用权限矩阵给成员分配「只读 / 读写」。
- **标签与筛选**：终端可以打多个标签，支持多选筛选（满足任一 / 满足全部）和关键字搜索。
- **直接连接**：client 从 server 取到连接信息后直接 SSH 连接目标主机，server 不做中继。
- **多终端标签**：同时打开多台终端，在标签栏之间切换；切到别的标签或回到列表页，连接都不会断。
- **文件传输**：终端页右侧的文件面板走 SFTP 浏览远端目录，拖拽或选文件上传、单选或多选下载，带进度、速度和取消；复用终端的连接，不用再登录一次。
- **命令行客户端**：`team-terminal` 用法接近 redis-cli——不带参数进入交互模式，带参数执行一条命令；`login`、`list`、`connect` 几个命令就够用。
- **审计**：登录、权限变更、取用连接信息都有记录；每条终端都保留连接记录（谁、何时、多久）。
- **凭据轮换提醒**：给终端的密码或私钥设置有效期，每次更换后自动重新计时；到期前 30 天在列表里标记，后台能看待轮换的终端和轮换历史。
- **站内信**：平台管理员在后台给指定用户、指定团队或全体用户发通知，server 也能把系统通知发给指定的人；桌面客户端侧边栏有未读徽标，点开即读。

## 架构

```
        client（Tauri 2 桌面应用）                  server（Bun）
┌──────────────────────────────────┐       ┌────────────────────────────────────┐
│ React + antd + xterm.js          │       │ Hono REST API            /api/*    │
│   │ invoke                      │ HTTPS │ 托管平台管理后台         /admin    │
│ Rust：russh / russh-sftp         │──────▶│ 团队 · 权限矩阵 · 标签 · 审计       │
│ 配置与令牌保存在本机（0600）      │       │ SQLite（bun:sqlite + Drizzle）     │
└──────────────┬───────────────────┘       │ 终端凭据 AES-256-GCM 加密           │
               │                           └──────────────────▲─────────────────┘
               │ SSH 直连，不经 server                        │ 浏览器
               ▼                                              │
        目标 Linux 主机                             平台管理员使用 admin 后台
```

| 组件              | 目录                              | 说明                                                                      |
| ----------------- | --------------------------------- | ------------------------------------------------------------------------- |
| `apps/server`     | Bun + Hono + bun:sqlite           | API、认证、权限、凭据加密、审计，并托管 admin 页面                        |
| `apps/admin`      | React + antd                      | 平台管理员使用：用户、团队、站内信、审计。由 server 托管在 `/admin`       |
| `apps/client`     | React + antd + xterm.js + Tauri 2 | 成员使用的桌面客户端，SSH 和 SFTP 由 Rust 侧（`russh`、`russh-sftp`）完成 |
| `apps/cli`        | Bun + ssh2                        | 成员使用的命令行客户端 `team-terminal`，打成单文件可执行程序              |
| `packages/shared` | TypeScript                        | 类型、zod 校验、API 客户端、筛选函数（三端共用）                          |
| `packages/ui`     | React                             | antd 主题、标签筛选条、标签选择器                                         |
| `scripts`         | TypeScript                        | 构建脚本与开发辅助（假主机、浏览器调试中继、图标生成）                    |

## 权限模型

「终端」是一条保存好的连接信息。团队成员对终端的权限只有两档：

| 权限             | 能做什么                                                                               |
| ---------------- | -------------------------------------------------------------------------------------- |
| **只读**（默认） | 查看连接信息（含密码）、连接终端。不能修改连接信息。                                   |
| **读写**         | 在只读的基础上，可以修改名称、地址、端口、用户名、密码或私钥、凭据有效期、标签、备注。 |

规则：

- 团队内所有成员都能看到团队里的全部终端，并且默认都是**只读**。之后加入的成员也一样。
- 只有**团队管理员**能在「团队设置 → 终端权限」里把成员对某个终端提升为读写。
- **团队管理员**和**终端的创建者**对该终端隐含读写。
- 只有团队管理员和终端创建者能**删除**终端。
- 任何成员都可以新建终端，也可以创建自己的团队（创建者即团队管理员）。
- 成员账号由平台管理员创建，团队管理员只能添加已存在的账号。
- **凭据有效期**属于连接信息，同样需要读写权限才能设置。每次更换密码或私钥都会记一条轮换记录（谁、何时），团队内所有成员都能看。

### 凭据轮换提醒

在新建或编辑终端时填写「凭据有效期」（天数，留空表示不提醒）。到期时间从最近一次设置或更换密码 / 私钥的时间起算，每次更换后自动重新计时，不需要手动改日期。

- 到期前 30 天，终端列表里名称旁会出现「N 天后到期」，过期后变成「已过期 N 天」；筛选条的「凭据状态」可以只看需要轮换的终端。
- 对终端有读写权限的人打开列表时，顶部会提示自己有几台终端需要处理；只读成员只看到标记，不出现提示。
- 终端详情抽屉里有完整的轮换记录。
- 平台管理员在后台的「凭据轮换」页可以看全平台待轮换的终端（带创建人，方便找人）和轮换记录，概览页有「待轮换凭据」计数。

### 站内信

平台管理员在后台的「站内信」页写一条通知，收件人三选一：指定用户、按团队（发给团队的全部成员）或全体用户；同一用户只会收到一份。发出去后不能修改或撤回，后台能看到每条通知的收件人数、已读数和每个人的阅读时间。

- 成员在桌面客户端侧边栏的「消息」里看收件箱，未读数显示在菜单后面。点开一条未读消息就标为已读，也可以「全部已读」或单条删除；删除只影响自己的收件箱。
- 客户端每 60 秒检查一次新消息，窗口回到前台时也会立刻刷新；没有实时推送。
- server 侧要给某些人发通知，统一调用 `apps/server/src/services/messages.ts` 的 `createMessage()`，可以带一个客户端内的跳转路径。目前还没有接入自动触发，见 ROADMAP。

## 快速开始

环境要求：[Bun](https://bun.sh) 1.3 或更高。构建桌面客户端另需 Rust（仓库用 `rust-toolchain.toml` 固定为 1.101.0，首次构建时 rustup 会自动安装）。

```bash
bun install

# 开发模式：API + 带热更新的 admin 后台，监听 http://localhost:3000
TT_ADMIN_PASSWORD=change-me bun run dev
```

打开 <http://localhost:3000/admin/>，用 `admin` 和你设置的密码登录，创建几个用户。

### 启动 server（生产）

```bash
bun run build                    # 构建 admin 页面和 server 到 dist/server
TT_SECRET_KEY=$(openssl rand -hex 32) TT_ADMIN_PASSWORD=change-me bun run start
```

首次启动时如果没有任何用户，会创建初始平台管理员 `admin`。密码取自 `TT_ADMIN_PASSWORD`；没有设置时随机生成并**只打印一次**，请留意启动日志。

也可以用发布出来的 Docker 镜像部署，见 [用发布出来的镜像部署和更新](#用发布出来的镜像部署和更新)。

### 桌面客户端

服务器地址写在 `apps/client/.env.development` 和 `apps/client/.env.production`，按运行方式二选一，构建时打进安装包，应用里没有修改入口：

```dotenv
# apps/client/.env.development —— 本地开发（bun run client:dev、tauri dev）
TT_SERVER_URL=http://localhost:3000

# apps/client/.env.production —— 打包（tauri build、GitHub Actions）
TT_SERVER_URL=https://terminal.zhngzh.us.ci
```

两个文件都进仓库：GitHub Actions 打包时读的就是仓库里的 `.env.production`，改正式地址就改它。然后构建：

```bash
cd apps/client
bunx tauri dev                   # 开发模式，启动桌面窗口
bunx tauri build                 # 构建，产物在 src-tauri/target/release/bundle/
```

打包前会检查 `.env.production`：不是合法的 http(s) 地址，或者仍然指向本机，构建会直接失败并说明原因；出现 `TT_SERVER_URL` 以外的配置项也会失败，因为这个文件会原样打进安装包，不能放密钥。确实要打一个指向本机的包时，加上 `TT_ALLOW_LOOPBACK_SERVER=1`。

客户端首次打开就是登录页。全平台的安装包由 GitHub Actions 构建，见 [构建与发布](#构建与发布)。

#### 多终端标签

从列表连接一台终端，它就会作为标签出现在内容区顶部；之后可以回到列表、去「我的团队」，连接一直在后台保持着，随时点标签切回去继续操作。侧边栏「终端」菜单后面的数字是当前打开的终端数，列表里已经打开的终端名称前有一个连接状态点。

- 同一台终端只开一个会话：再次点「连接」只是切到它的标签（已经断开的会顺手重连）。
- 标签上的 `×` 或鼠标中键关闭标签，会断开对应的连接并上报访问结束。关掉当前标签时自动切到相邻的标签。
- 刷新或关闭窗口、退出登录时，所有会话一起结束并上报。

| 操作                | 快捷键                                                                      |
| ------------------- | --------------------------------------------------------------------------- |
| 下一个 / 上一个标签 | `Ctrl+Tab` / `Ctrl+Shift+Tab`，或 `Cmd(Ctrl)+Shift+]` / `Cmd(Ctrl)+Shift+[` |
| 跳到第 n 个标签     | `Cmd(Ctrl)+1` … `8`；`Cmd(Ctrl)+9` 跳到最后一个                             |
| 关闭当前标签        | `Cmd(Ctrl)+Shift+W`                                                         |

#### 文件面板

终端连上后，点头部的「文件」，右侧会打开这台主机的文件面板（SFTP）。面板的开关状态会记住，换标签或回到列表再进来都沿用；每个终端记住自己上次所在的目录。断开连接后面板不可用，重连后自动恢复。

- **浏览**：点目录名进入，面包屑或「家目录」「上一级」跳转，「隐藏文件」控制要不要显示 `.` 开头的文件。点「刷新」重新读取。
- **上传**：点「上传」选文件，或者把文件从访达 / 资源管理器拖到面板里，都会传到当前目录。远端已有同名文件时先问一次：覆盖，或跳过这些只传其余的。
- **下载**：行尾的下载按钮、双击文件、右键菜单，或勾选多项后点「下载所选」。单个文件弹「保存到」对话框；多个文件选一个目标文件夹，本地已有同名文件时同样先问一次。
- **整理**：右键或行尾按钮可以新建文件夹、重命名、删除。删除只针对文件和空目录（非空目录服务器会拒绝），不递归。
- **传输**：面板底部的传输列表显示进度、速度，传输中可以取消。关掉面板或切到别的标签，传输照常进行，头部「文件」按钮上会显示进行中的数量。下载先写 `.part` 临时文件，写完再改名，中断不会留下半截的目标文件；上传中途取消会尽量删掉远端传了一半的文件。

面板和终端共用同一条 SSH 连接，不再单独握手，连接记录也只有一条。浏览器调试模式（见下文）拿不到本地文件，面板会显示「仅桌面端可用」。

### CLI 客户端

`team-terminal` 是命令行版本的客户端，用法接近 redis-cli：不带参数进入交互模式，带参数执行一条命令后退出。服务器地址和桌面端一样在打包时固定（`apps/cli/.env.*`），命令行上没有指定地址的参数。

```bash
team-terminal                      # 交互模式：team-terminal> 提示符下逐条输入命令
team-terminal login                # 登录，密码会提示输入，不回显
team-terminal list                 # 所有团队里可访问的终端（带 ID 列），ls 是别名
team-terminal list nginx --json    # 关键字筛选（名称、地址、用户名、标签、团队名），--json 给脚本用
team-terminal connect web-1        # 连接：ID（完整或开头几位）、「团队/名称」、名称，或名称的一部分（唯一时）
team-terminal logout
```

交互模式里另有 `help`、`clear`、`exit`（`quit`）；Tab 补全命令和终端名，↑↓ 翻历史，Ctrl+L 清屏，Ctrl+C / Ctrl+D 退出。连接后在新行开头输入 `~.` 断开连接（与 ssh 相同，`~?` 查看帮助）。连接记录和桌面端一样会上报到 server（客户端描述为 `TeamTerminal CLI <版本> (<系统>)`）。

登录态、已信任的主机指纹和命令历史保存在本机配置目录（macOS `~/Library/Application Support/team-terminal/`，Linux `$XDG_CONFIG_HOME/team-terminal/`，Windows `%APPDATA%\team-terminal\`，可用 `TT_CONFIG_DIR` 改），令牌和指纹文件权限 0600。主机指纹的首次信任确认（TOFU）与桌面端规则一致，但两边各自记录。开发时用 `bun run cli:dev` 从源码运行；构建方式见 [CLI](#cli)。

### 不装桌面端，在浏览器里调试客户端界面

浏览器不能直接建立 TCP 连接，仓库里带了一个只监听回环地址的开发用中继：

```bash
bun run dev                      # server，http://localhost:3000
bun run dev:relay                # 中继，ws://127.0.0.1:2422/ssh
bun run client:dev               # client 界面，http://localhost:1420
bun run dev:sshd                 # 可选：本机假主机 127.0.0.1:2222，任意用户名 + 任意非空密码
```

开发时不用配置服务器地址，`apps/client/.env.development` 已经指向 `http://localhost:3000`。新建一条指向 `127.0.0.1:2222` 的终端，就能对着假主机走通完整的连接流程。假主机的 sftp 子系统交给系统的 `sftp-server`（macOS 自带，Debian / Ubuntu 装 `openssh-sftp-server`，可用 `FAKE_SSHD_SFTP_SERVER` 指定路径），启动日志会打印找到的路径。

文件面板依赖 Tauri 的 Rust 侧和本地文件对话框，在浏览器里调试不了：面板会显示「仅桌面端可用」。要调它用 `cd apps/client && bunx tauri dev`，界面改动同样有热更新。

## 配置项

全部通过环境变量配置。

| 变量                                   | 默认值    | 说明                                                                   |
| -------------------------------------- | --------- | ---------------------------------------------------------------------- |
| `PORT`                                 | `3000`    | 监听端口                                                               |
| `TT_HOST`                              | `0.0.0.0` | 监听地址                                                               |
| `TT_DATA_DIR`                          | `./data`  | 数据目录，存放 SQLite 数据库和自动生成的密钥文件                       |
| `TT_SECRET_KEY`                        | 无        | 加密终端凭据的主密钥，任意长度的字符串。**丢失后已保存的凭据无法解密** |
| `TT_ADMIN_USERNAME`                    | `admin`   | 初始平台管理员的用户名                                                 |
| `TT_ADMIN_PASSWORD`                    | 随机生成  | 初始平台管理员的密码，只在创建该用户时使用一次                         |
| `TT_TLS_CERT_FILE` / `TT_TLS_KEY_FILE` | 无        | 同时设置后由 server 直接提供 HTTPS                                     |
| `TT_TRUST_PROXY`                       | `false`   | 在反向代理后面时设为 `1`，信任 `X-Forwarded-For`                       |
| `TT_COOKIE_SECURE`                     | `false`   | 设为 `1` 时给 admin 的登录 cookie 加 `Secure`                          |
| `TT_CORS_ORIGINS`                      | 见下      | 额外允许的跨域来源，逗号分隔                                           |
| `NODE_ENV`                             | 无        | 为 `production` 时不启用热更新                                         |

默认允许的跨域来源是 Tauri 的 `tauri://localhost`、`http://tauri.localhost`，以及开发地址 `http://localhost:1420`、`http://127.0.0.1:1420`。

关于主密钥：没有设置 `TT_SECRET_KEY` 时，server 会在数据目录生成一个 `secret.key`（权限 0600）并打印警告。生产环境请显式设置 `TT_SECRET_KEY`，或妥善保管这个文件。

## 构建与发布

### server

```bash
bun run build                              # 普通构建：dist/server/index.js + dist/server/admin/
bun run build:binaries                     # 单文件可执行：dist/teamterminal-server-<os>-<arch>
bun run build:binaries bun-linux-x64      # 只打指定目标
```

单文件可执行程序内嵌了 Bun 运行时、admin 页面和数据库迁移，部署时只需要这一个文件和一个数据目录：

```bash
./dist/teamterminal-server-linux-x64
```

`build:binaries` 默认打 `bun-linux-x64`、`bun-linux-arm64`、`bun-darwin-arm64` 三个目标，也可以传入其他 Bun 支持的目标，例如 `bun-windows-x64`。交叉打包不需要额外的工具链，在一台 macOS 或 Linux 机器上就能为所有目标生成可执行文件。

Linux 版本基于 glibc，可以直接在 Debian、Ubuntu 等 glibc 发行版上运行，不能直接在 Alpine 等 musl 环境里运行。

### Docker 镜像

`apps/server/Dockerfile` 用上面的单文件可执行程序组装镜像：基于 `debian:bookworm-slim`，以非 root 用户（uid 10001）运行，数据目录固定在 `/data`，内置了基于 `/api/health` 的健康检查。构建上下文是仓库根目录，Bun 在构建阶段里自带，本机不需要安装：

```bash
docker build -f apps/server/Dockerfile -t teamterminal-server .

docker run -d --name teamterminal \
  -p 3000:3000 \
  -v teamterminal-data:/data \
  -e TT_ADMIN_PASSWORD=change-me \
  teamterminal-server
```

配置项和直接运行二进制时完全一样，通过环境变量传入（见 [配置项](#配置项)）。数据库和密钥文件都在 `/data`，挂载卷来持久化：用命名卷可以直接用；绑定宿主机目录时要保证容器里的用户写得进去（`chown -R 10001:10001 <目录>`）。

推送 `client-v*` tag 时，发布流程会把镜像推到 GitHub Packages：`ghcr.io/<用户名>/<仓库名>/server`（全小写，例如 `ghcr.io/loveyou3000/teamterminal/server:0.1.2`），tag 为对应的版本号和 `latest`，包含 linux/amd64 和 linux/arm64 两个平台。仓库是公开的，发布出去的镜像也是公开的，可以直接 `docker pull`；如果以后把仓库或这个镜像改成私有，拉取前需要先 `docker login ghcr.io`。

#### 用发布出来的镜像部署和更新

`bun run deploy` 用发布流程推到 ghcr.io 的镜像，在部署机上起一个常驻的 server 容器：名为 `teamterminal`，数据放在命名卷 `teamterminal-data`，随 Docker 自动重启。每次发版之后跑一次，就会拉取新镜像并重建容器，数据不受影响：

```bash
bun run deploy            # 部署当前仓库版本号对应的镜像；发版后 main 上的版本号就是刚发布的版本
bun run deploy --latest   # 部署 latest
bun run deploy 0.1.3      # 回退到指定版本
```

流程是：拉镜像 → 停掉并删除旧容器 → 用新镜像启动 → 等 `/api/health` 就绪并核对版本号。新容器没能就绪时会打印它的日志，把旧镜像的容器启动回来，并以非 0 退出。首次部署时可以用 `--port`、`--env-file <文件>` 和 `--tz <时区>` 指定端口、`TT_*` 配置项和容器时区（默认用部署机的时区），这些会记在容器上，之后的部署沿用；只改这些参数而镜像没变时，也会用同一个镜像重建容器。镜像名从 `git remote` 推出来，也可以用环境变量 `TT_SERVER_IMAGE` 指定。

如果之前是用 `bun run dev` 直接跑的，想带着原有数据迁到容器里：先停掉 dev server，把数据目录复制进命名卷，再执行 `bun run deploy`。原来的 `data/` 目录不会被改动，可以留作备份。

```bash
docker volume create teamterminal-data
docker run --rm --user root --entrypoint sh \
  -v teamterminal-data:/data -v "$PWD/data:/src:ro" \
  ghcr.io/<用户名>/<仓库名>/server:<版本> \
  -c 'cp /src/secret.key /src/teamterminal.sqlite* /data/ && chown -R 10001:10001 /data && chmod 700 /data && chmod 600 /data/*'
```

容器里访问不到宿主机的 `127.0.0.1`：登记成回环地址的终端（比如本机的测试 sshd）要把地址改成 `host.docker.internal`。

### 桌面客户端

`bun run client:build` 在当前平台上构建安装包。Linux 上需要 Tauri 的系统依赖（`libwebkit2gtk-4.1-dev`、`libappindicator3-dev`、`librsvg2-dev`、`patchelf`），macOS 需要 Xcode 命令行工具，Windows 需要 WebView2。

`.github/workflows/client-release.yml` 提供了六个目标的构建矩阵（Linux x64 / arm64、macOS x64 / arm64、Windows x64 / arm64）。推送 `client-v*` 形式的 tag，或在 Actions 页面手动触发，产物会作为 workflow artifact 上传；推送 tag 时，六个平台全部构建成功后还会自动创建同名 Release，附上各平台的安装包和 CLI 可执行文件，变更说明取自上一个 `client-v*` tag 之后的提交。CI 打包读的是仓库里的 `apps/client/.env.production`，触发前先确认里面是正式地址，否则构建会失败。客户端全部构建成功后，同一个流程还会把 server 打成 Docker 镜像并推送，见 [Docker 镜像](#docker-镜像)。

### CLI

```bash
bun run build:cli                                 # 单文件可执行：dist/team-terminal-<os>-<arch>
bun run build:cli bun-linux-x64 bun-windows-x64   # 只打指定目标
```

内嵌 Bun 运行时和 `ssh2`，把 `dist/team-terminal-<os>-<arch>` 改名为 `team-terminal` 放进 PATH 即可使用。默认打 `bun-darwin-arm64`、`bun-darwin-x64`、`bun-linux-x64`、`bun-linux-arm64` 四个目标，也可以传其他 Bun 支持的目标（如 `bun-windows-x64`，尚未验证）。打包读的是仓库里的 `apps/cli/.env.production`，检查项与桌面端相同（见 `scripts/server-url.ts`）。推送 `client-v*` tag 时，发布流程会把 Linux / macOS / Windows 五个目标的 CLI 二进制和安装包一起附到 Release。

## 部署建议

- **生产环境不要用 `bun run dev`**。它是跑在终端里的前台进程，还带热更新，关掉终端或改动工作区文件都会影响线上。生产用 `bun run deploy`（发布镜像）或 `bun run start`。
- **务必使用 HTTPS**。客户端登录令牌和取用的终端凭据都经过网络传输。可以用 `TT_TLS_*` 让 server 直接提供 HTTPS，也可以放在 nginx / caddy 等反向代理后面（此时设置 `TT_TRUST_PROXY=1` 和 `TT_COOKIE_SECURE=1`）。
- **保护数据目录**。数据库里有加密后的凭据，`secret.key`（如果使用）是解密它们的钥匙。两者的备份要分开保存。
- **网络要求**：客户端要能访问 server，也要能直接访问目标主机的 SSH 端口。

## 开发

```bash
bun run typecheck               # TypeScript 检查（所有包 + scripts）
bun run lint                    # Biome 检查
bun run format                  # Biome 自动修复
bun test                        # server 接口测试 + 共享函数单测 + CLI 单测
bun run cli:dev                 # 从源码运行 CLI，读 apps/cli/.env.development（默认指向本机 3000）
cd apps/client/src-tauri && cargo test   # Rust SSH / SFTP 核心（对着假主机做集成测试，含上传、下载、取消）
```

改数据库的流程：修改 `apps/server/src/db/schema.ts` → `bun run db:generate` 生成 SQL → `bun run db:vendor` 内嵌到代码。server 启动时自动执行尚未应用的迁移。

## API 一览

前缀 `/api`。client 用 `Authorization: Bearer <token>`，admin 后台用 cookie。

| 区域     | 接口                                                                                                                                                       |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 认证     | `POST auth/login`、`POST auth/logout`、`GET auth/me`、`POST auth/change-password`                                                                          |
| 团队     | `GET teams`、`POST teams`、`GET teams/:id`、成员的增删查改（`/teams/:id/members`）                                                                         |
| 权限矩阵 | `GET` / `PUT teams/:id/permissions`（仅团队管理员）                                                                                                        |
| 终端     | `GET teams/:id/terminals`、`POST teams/:id/terminals`、`GET` / `PATCH` / `DELETE terminals/:id`                                                            |
| 连接     | `POST terminals/:id/credential`（取连接信息，同时记一条连接记录）、`POST terminal-access/:id/end`                                                          |
| 轮换记录 | `GET terminals/:id/rotations`（团队成员可读，新的在前，最多 50 条）                                                                                        |
| 站内信   | `GET messages`（`filter=all\|unread`，我的收件箱）、`GET messages/unread-count`、`POST messages/:id/read`、`POST messages/read-all`、`DELETE messages/:id` |
| 平台管理 | `/admin/stats`、`/admin/users*`、`/admin/teams*`、`/admin/audit-logs`、`/admin/terminal-access`                                                            |
|          | `/admin/terminal-credentials`（设置了有效期的终端，`status=due\|expired\|expiring\|all`）、`/admin/credential-rotations`                                   |
|          | `/admin/messages`（`GET` 已发列表、`POST` 发送）、`/admin/messages/:id/recipients`（收件人与阅读状态）                                                     |
| 其他     | `GET health`                                                                                                                                               |

所有终端相关的响应都不包含密码或私钥，只有 `POST terminals/:id/credential` 例外。轮换记录只有时间、操作人和认证方式，不含凭据内容。

## 已知局限

- 连接凭据在连接时下发给客户端，只在内存中使用，不落盘、不打日志。能连接终端的成员本来就可以用这些凭据，但这是「信任客户端」的模型。
- server 只知道「谁在何时取用了哪条终端的连接信息」和客户端上报的连接起止时间，看不到会话内容。
- 刷新、关闭窗口和退出登录时客户端会上报连接结束（尽力而为）；客户端崩溃或被强杀时来不及上报。同一客户端下次连接同一终端时，旧的未结束记录会被自动结束；在那之前它一直显示为「未结束」。
- 没有自注册，账号只能由平台管理员创建。
- 客户端的服务器地址都在打包时固定，换地址需要改各自的 `.env.production`（`apps/client/.env.production`、`apps/cli/.env.production`）后重新打包并分发。
- CLI 的已信任主机指纹与桌面端分开记录；`team-terminal connect` 需要在终端里交互运行（不支持管道输入）。
- 界面只有中文，数据库只支持 SQLite（单实例）。
- 主机指纹采用首次连接时信任（TOFU）：第一次连接会让用户确认指纹，之后指纹变化会拒绝连接。
- 凭据到期只提醒，不阻止连接：到期后仍然可以取用连接信息、连接终端。
- 文件面板只传单个文件：上传、下载都不递归文件夹（拖进文件夹会跳过并提示），删除也只删文件和空目录。它和终端共用一条 SSH 连接，大文件传输时终端的响应可能略慢；终端断开时进行中的传输会失败。
- 文件面板只在桌面端可用，浏览器调试模式（`client:dev` + `dev:relay`）下显示「仅桌面端可用」。
- 站内信靠客户端轮询（每 60 秒），不是实时推送；已发送的消息不能撤回；server 自动通知的触发（凭据到期、权限变更等）还没有接入。

后续计划见 [ROADMAP.md](ROADMAP.md)。

## 许可证

尚未指定。仓库是公开的，对外发布或引入外部贡献者之前需要先添加 LICENSE。
