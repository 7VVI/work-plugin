# 服务端部署指南

Dock 的云端服务（`dock-cloud`）负责三件事：账号/服务器/中间件等数据的同步与版本历史、Web 管理面板、以及 SSH 终端和数据库工作台的堡垒机转发。

**只装扩展也能用**：本地台账、自动填充、笔记都不依赖服务端。只有「云端同步」「Web 面板」「SSH 终端」「数据库在线管理」需要部署它。

- 当前文档对应版本：**1.0.2**
- 发布包与预构建镜像：[Releases](https://github.com/7VVI/work-plugin/releases)

---

## 1. 前置条件

| 项目 | 要求 |
| --- | --- |
| Docker | 24 及以上（含 Compose v2） |
| 服务端主机 | 能访问要连的 SSH 端口与数据库端口（通常放在内网） |
| 对外访问 | 建议一个域名 + HTTPS 反向代理；纯内网可用 `http://内网IP:8080` |
| 资源 | 1 vCPU / 512MB 内存起步；数据量取决于版本历史保留条数 |

端口约定：容器监听 `8080`，SQLite 数据固定放在 `/data`。

---

## 2. 部署方式一：预构建镜像（推荐）

Release 里提供了镜像归档 `dock-cloud-1.0.2.tar.gz`（`docker save` 产物），适合不能访问外网构建的机器：

```bash
# 1) 下载并校验
curl -LO https://github.com/7VVI/work-plugin/releases/download/1.0.2/dock-cloud-1.0.2.tar.gz
curl -LO https://github.com/7VVI/work-plugin/releases/download/1.0.2/dock-cloud-1.0.2.tar.gz.sha256
sha256sum -c dock-cloud-1.0.2.tar.gz.sha256

# 2) 导入镜像
docker load -i dock-cloud-1.0.2.tar.gz

# 3) 启动（先准备好三个密钥，见第 4 节）
docker run -d --name dock-cloud \
  --restart unless-stopped \
  -p 8080:8080 \
  -v dock-data:/data \
  -e DOCK_ADMIN_SECRET='<管理员密钥>' \
  -e DOCK_API_TOKEN='<扩展同步 Token>' \
  -e DOCK_DATA_KEY='<32 位以上数据密钥>' \
  -e DOCK_PUBLIC_ORIGIN='https://dock.example.com' \
  dock-cloud:1.0.2
```

访问 `http://服务器IP:8080/`，输入「管理员密钥」即可进入 Web 面板。

> 直接暴露 HTTP 时要把 `DOCK_COOKIE_SECURE` 设为 `false`，否则浏览器不会回传登录 Cookie。

---

## 3. 部署方式二：源码构建

```bash
git clone https://github.com/7VVI/work-plugin.git
cd work-plugin

cp .env.example .env
# 编辑 .env：至少填 DOCK_ADMIN_SECRET / DOCK_API_TOKEN / DOCK_DATA_KEY / DOCK_PUBLIC_ORIGIN

docker compose up -d --build
docker compose logs -f dock-cloud
```

`docker-compose.yml` 已经带上了推荐配置：只读根文件系统、`/tmp` tmpfs、`no-new-privileges`、命名卷 `dock-data` 持久化 `/data`。

重新构建前建议先 `docker compose pull`（基础镜像 node:22）以拿到安全更新。

---

## 4. 环境变量

### 4.1 必填

| 变量 | 说明 |
| --- | --- |
| `DOCK_ADMIN_SECRET` | Web 面板登录密钥。建议 32 位以上随机串 |
| `DOCK_API_TOKEN` | 扩展同步用的 API Token，与管理员密钥分开 |
| `DOCK_DATA_KEY` | 数据落盘加密密钥，**至少 32 个字符**；不填则回退用 `DOCK_ADMIN_SECRET`（要求它够长） |

生成随机值：

```bash
openssl rand -base64 32
```

### 4.2 网络与会话

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `8080` | 容器内监听端口 |
| `HOST` | `0.0.0.0` | 监听地址 |
| `DOCK_PUBLIC_ORIGIN` | 空 | 面板对外地址，用于 CSRF Origin 校验，例如 `https://dock.example.com` |
| `DOCK_COOKIE_SECURE` | `true` | 通过 HTTPS 访问时保持 `true`；纯 HTTP 调试设为 `false` |
| `DOCK_TRUST_PROXY` | `false` | 放在反向代理后面时设为 `true`（compose 已默认 `true`） |
| `DOCK_SESSION_DAYS` | `30` | 登录会话有效期（1–3650 天），登录后可在面板里改 |
| `DOCK_DB` | `./data/dock.sqlite` | SQLite 路径，容器内固定 `/data/dock.sqlite` |
| `DOCK_WEB_DIST` | `../dist-web` | Web 面板静态资源目录，镜像内为 `/app/public` |
| `DOCK_HISTORY_LIMIT` | `100` | 版本历史保留条数（1–1000） |
| `TZ` | `Asia/Shanghai` | 时区 |

### 4.3 SSH 终端

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `DOCK_SSH_ENABLED` | `true` | 设为 `false` 完全关闭 SSH 终端 |
| `DOCK_SSH_MAX_SESSIONS` | `8` | 全局并发会话上限（1–64） |
| `DOCK_SSH_MAX_PER_SERVER` | `2` | 单台服务器并发上限（1–16） |
| `DOCK_SSH_IDLE_MS` | `1800000` | 空闲断开时间（毫秒） |
| `DOCK_SSH_TICKET_TTL_MS` | `30000` | 一次性票据有效期（毫秒） |
| `DOCK_SSH_FS_ENABLED` | `true` | SFTP 文件管理开关 |
| `DOCK_SSH_FS_MAX_EDIT` | `2097152` | 在线编辑单文件上限（2MB） |
| `DOCK_SSH_FS_MAX_TRANSFER` | `209715200` | 上传/下载单文件上限（200MB） |

### 4.4 数据库工作台

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `DOCK_DB_ENABLED` | `true` | 设为 `false` 完全关闭数据库在线管理 |
| `DOCK_DB_MAX_SESSIONS` | `8` | 全局并发会话上限（1–64） |
| `DOCK_DB_MAX_PER_MIDDLEWARE` | `2` | 同一中间件并发上限（1–16） |
| `DOCK_DB_IDLE_MS` | `1800000` | 空闲断开时间（毫秒） |
| `DOCK_DB_TICKET_TTL_MS` | `30000` | 一次性票据有效期（毫秒） |
| `DOCK_DB_CONNECT_TIMEOUT_MS` | `8000` | 连接超时 |
| `DOCK_DB_QUERY_TIMEOUT_MS` | `30000` | 单条 SQL 超时 |
| `DOCK_DB_MAX_ROWS` | `500` | 单次结果行数上限（硬上限 5000） |
| `DOCK_DB_MAX_RESULT_BYTES` | `2097152` | 单次结果字节上限，超出截断 |
| `DOCK_DB_MAX_TEXT_CELL_BYTES` | `65536` | 单元格文本截断长度 |
| `DOCK_DB_SQLITE_ROOTS` | `/data/sqlite` | 允许访问的 SQLite 目录，逗号分隔 |
| `DOCK_DB_READ_ONLY` | `false` | `true` 时只放行 `SELECT` / `SHOW` / `EXPLAIN` |

---

## 5. 反向代理

必须支持 WebSocket Upgrade，并且要转发 `/api/ssh/ws`、`/api/db/ws`。

### Nginx

```nginx
server {
  listen 443 ssl http2;
  server_name dock.example.com;

  ssl_certificate     /etc/letsencrypt/live/dock.example.com/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/dock.example.com/privkey.pem;

  client_max_body_size 32m;

  location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
  }

  # 终端与数据库工作台：WebSocket
  location ~ ^/api/(ssh|db)/ws$ {
    proxy_pass http://127.0.0.1:8080;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_read_timeout 3600s;
    proxy_send_timeout 3600s;
    proxy_buffering off;
  }
}
```

### Caddy

```caddy
dock.example.com {
  reverse_proxy 127.0.0.1:8080
}
```

Caddy 会自动处理 WebSocket 升级，无需额外配置。

> 终端票据以 query 参数传给 `/api/ssh/ws`、`/api/db/ws`，建议在反代日志里对 `ticket` 参数做屏蔽或脱敏。

---

## 6. 扩展端接入

1. 打开扩展的后台面板 → 设置 → 云端同步。
2. 云端地址填 `https://dock.example.com`（内网可填 `http://192.168.1.10:8080`）。
3. API Token 填服务端的 `DOCK_API_TOKEN`，点「测试连接」。
4. 打开「启用云端持久化」，会立即保存并触发首次同步。
5. 状态栏右侧会显示云端状态；之后的改动会在后台面板打开时自动同步。

配置完成后，「服务器 → 连接」「中间件 → 打开数据库」入口才会出现；未配置云端时这两个入口保持隐藏。

---

## 7. 数据与备份

| 内容 | 位置 |
| --- | --- |
| 主数据与版本历史 | `/data/dock.sqlite`（含 `-wal`、`-shm`） |
| SQLite 中间件库文件 | 挂载到 `/data/sqlite` 的宿主机目录 |

备份方式：

```bash
# 停机备份（最稳）
docker compose stop dock-cloud
cp -a ./data /path/to/backup
docker compose start dock-cloud

# 运行中一致性备份
docker compose exec dock-cloud node -e "require('better-sqlite3')('/data/dock.sqlite').exec(\"VACUUM INTO '/data/backup.sqlite'\")"
docker compose cp dock-cloud:/data/backup.sqlite ./backup-$(date +%F).sqlite
```

镜像以非 root 的 `node` 用户运行，挂载目录需要可写。

---

## 8. 密钥轮换

- **改管理员密钥 / API Token**：修改 `.env` 后 `docker compose up -d`。改管理员密钥会让已有 Web 会话立即失效。
- **轮换数据密钥**：设置新的 `DOCK_DATA_KEY`，同时把旧值放到 `DOCK_DATA_KEY_OLD`，启动一次即可；服务会用新密钥重加密当前状态与全部历史版本。若新旧都不匹配，容器会拒绝启动，避免覆盖数据。

---

## 9. 升级

```bash
# 预构建镜像
docker load -i dock-cloud-<新版本>.tar.gz
docker compose down
docker compose up -d        # 使用新 tag

# 源码构建
git pull
docker compose up -d --build
```

**升级顺序**：先升级服务端，再升级扩展。新服务端兼容旧快照；旧服务端不认识笔记表与 `/api/ssh/*`、`/api/db/*`，会出现同步字段丢失或终端提示「请先升级服务端」。

升级前建议先做一次备份（第 7 节）。

---

## 10. 健康检查与排障

```bash
# 健康检查（含功能开关状态）
curl -s http://127.0.0.1:8080/api/health | jq

# 容器状态与日志
docker compose ps
docker compose logs --tail=200 dock-cloud
```

| 现象 | 排查方向 |
| --- | --- |
| 容器启动即退出 | 日志里会提示缺少 `DOCK_ADMIN_SECRET` / `DOCK_API_TOKEN`，或 `DOCK_DATA_KEY` 少于 32 字符 |
| 面板能开但登录后又跳回登录页 | `DOCK_COOKIE_SECURE=true` 却在用 HTTP 访问；或 `DOCK_PUBLIC_ORIGIN` 与实际访问地址不一致 |
| 扩展「测试连接」失败 | 地址尾部多了 `/api`；Token 填的是管理员密钥；反代未透传 `Authorization` |
| 终端连上就断开 / 一直转圈 | 反代没转发 WebSocket；或服务端到目标 SSH 端口不通 |
| 数据库打开提示「服务端版本过旧」 | 旧服务端没有 `/api/db/*`，升级服务端镜像 |
| 提示「服务端未启用数据库管理」 | `DOCK_DB_ENABLED=false`，改回 `true` 并重启 |
| SQLite 中间件打不开 | 库文件不在 `DOCK_DB_SQLITE_ROOTS` 白名单目录内，或目录不可写 |

更多实现细节（票据模型、加密方式、同步协议）见 [技术细节](./technical-details.md)。
