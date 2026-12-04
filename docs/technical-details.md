# 技术细节

本文记录 Dock 的实现方式与取舍，面向二次开发与运维排障。面向使用的功能说明见 [README](../README.md)，部署步骤见 [服务端部署](./deploy-server.md)。

---

## 1. 架构总览

Dock 由三部分组成，扩展在没有服务端时也能独立工作：

```
┌────────────────────────── Chrome / Edge 扩展 ──────────────────────────┐
│                                                                        │
│  background (Service Worker)     content script (all_frames)           │
│   · 快捷键 / 右键菜单              · 登录表单识别                       │
│   · 标签页监控与徽标               · 账号选择面板                       │
│   · 消息路由 / 云端健康检查         · 自动填充与触发按钮                 │
│   · 加密密钥会话恢复                                                    │
│                                                                        │
│  dashboard (Vue SPA)              popup (快速搜索 / 收藏)                │
│   · 系统 / 服务器 / 中间件 / 配置 / 笔记                                 │
│   · 云端同步设置、版本历史                                              │
│   · Dexie → IndexedDB（本地唯一数据源）                                  │
└────────────────────────────────┬───────────────────────────────────────┘
                                 │ HTTPS（Bearer Token）
                                 │ WebSocket（一次性票据）
                    ┌────────────▼────────────┐
                    │  dock-cloud (Fastify)   │
                    │  · 快照 + 版本历史        │
                    │  · Web 面板（复用 SPA）   │
                    │  · SSH 堡垒机 / DB 网关   │
                    │  · SQLite 持久化         │
                    └─────────────────────────┘
```

设计原则：

- **本地优先**：所有读写先落 IndexedDB，云端同步是可选增强。
- **服务端不存明文**：落盘前用 `DOCK_DATA_KEY` 派生的 AES-256-GCM 加密。
- **远程能力只在服务端执行**：SSH 与数据库都跑在服务端，扩展只做协议透传。

## 2. 项目结构

```
src/
├── background/       # Service Worker：快捷键、右键菜单、标签监控、消息路由、密钥会话
├── content/          # Content Script：表单识别、自动填充、账号面板、触发按钮
├── dashboard/        # 管理面板（Vue SPA）
│   ├── components/   # 布局 / 业务组件（含 notes 编辑器、db 工作台组件）
│   ├── views/        # 路由视图
│   └── styles/       # 设计令牌与全局样式
├── popup/            # 弹窗：搜索与收藏
├── web/              # 云端 Web 面板入口（复用 dashboard，跑在内存 IndexedDB 上）
└── shared/
    ├── crypto/       # PBKDF2 / AES-GCM、密钥会话、密钥材料存储
    ├── db/           # Dexie schema、仓库层、客户端与 WS
    ├── services/     # 业务服务（系统/账号/服务器/中间件/配置/导入导出/自动填充）
    ├── sync/         # 快照、恢复、脏标记、墓碑、调度
    ├── stores/       # Pinia 状态
    ├── types/        # 类型与枚举
    └── utils/        # URL 匹配、时间、剪贴板等

shared/protocol/      # 扩展与服务端共用的协议：同步快照、SSH WS、DB WS、限制常量
server/src/           # Fastify 服务：auth、stateStore、ssh/、db/、ticketStore
scripts/store-assets/ # 商店素材生成（截图 + 合成）
```

## 3. 本地存储与数据模型

- 数据库：Dexie 封装 IndexedDB，库名 `NavPortalDB`，当前 schema 版本 8。
- 表：`systems` / `accounts` / `servers` / `middlewares` / `tags` / `groups` / `configProjects` / `configDefs` / `noteBooks` / `notes` / `noteAssets` / `recents` / `deletions` / `meta`。
- 仓库层（`shared/db/repositories`）只做单表读写与排序，业务规则放在 `services`。
- 删除采用**墓碑**：删记录时同时写 `deletions`（`entityType:entityId`），同步时带上，避免"本地缺失"被误判成删除。
- 每个业务表写入都会经过 Dexie middleware 标记为 dirty，同步调度器据此决定是否上传。

默认账号规则：一个系统最多一个默认账号，且非空系统始终有一个；编辑、删除、导入后会自动校正。

## 4. 加密与主密码

| 项目 | 取值 |
| --- | --- |
| 密钥派生 | PBKDF2-SHA256，600,000 次迭代，16 字节随机盐 |
| 数据加密 | AES-256-GCM，每次随机 IV，密文与 IV 一起存 `EncryptedField` |
| 校验器 | 用固定明文加密后落盘，解锁时解密比对，避免存密码哈希 |
| 会话 | CryptoKey 只存在内存；自动锁定时清空 |

- `EncryptedField` 有两种形态：`{ __encrypted: true, iv, ciphertext }` 与 `{ __encrypted: false, value }`。未启用主密码时明文存本地库。
- 主密码开关、修改密码会重新加密账号密码、服务器密码与私钥、中间件密码、云端 Token；任何一条解不开都会整体中止，不会写空值。
- MV3 的 Service Worker 会被回收，密钥随之丢失。解锁后会把原始密钥写入 `chrome.storage.session`（仅扩展进程可读、关闭浏览器即清空），Worker 重启后自动恢复，避免"已解锁却填不出密码"。
- 自动锁定默认 5 分钟空闲，可在设置里调整。

## 5. 自动填充

### 5.1 站点匹配

`shared/utils/url.ts` 计算标签页 URL 与系统保存 URL 的匹配：

1. host（hostname + 端口）必须一致；`www.` 前缀差异视为同站。
2. 路径按**段**比较：保存 `/app` 匹配 `/app` 与 `/app/xxx`，不匹配 `/app2`。
3. 保存了 hash 路由（`#/app`）时，标签页的 hash 路由也要匹配。
4. 得分 = 基础分 + 路径深度 + hash 深度 + 查询参数命中；完整 URL 全等额外加分。
5. 同分时依次按「查询参数命中 → 协议一致」收敛。
6. 路径完全不匹配时退回同 host 匹配（登录页常常和保存地址不同路径）；此时如果同 host 有多个系统，仍然交给用户选择。

### 5.2 注入与触发

- content script 以 `all_frames: true` 注入，登录表单位于 iframe 时按该 frame 自己的 URL 匹配账号，background 用 `frameId` 定向发消息，避免用顶层页面账号误填。
- 触发来源统一收敛到 `tryAutoFillTab(tabId, url, frameId)`：标签页加载完成、content script 上报「页面有登录表单」、快捷键、右键菜单。
- 同一 `(tabId, frameId, url)` 的并发触发会合并；消息带 `targetUrl`，内容脚本校验文档未变化后才填充。
- 只填空白表单：密码框已有值时不再覆盖；用户名被用户改过也不覆盖。
- 填充使用原生 `value` setter + `input`/`change` 事件，兼容 React / Vue 受控组件。

### 5.3 账号选择面板

- 唯一账号：直接填充，同时展示一项确认面板。
- 多账号且有默认账号：先填默认账号，面板列出全部账号供切换。
- 无默认账号或多个系统并列匹配：只弹面板，不替用户猜。
- 面板锚定输入框，自动避让视口边缘；支持搜索、`↑↓`、`Enter`、`Esc`、点击外部关闭；深色模式适配。
- 排序：最近使用 → 默认账号 → 创建时间；最近使用的账号 id 存 `chrome.storage.local`。
- 没有可填账号时，面板按原因提示（保险库锁定 / 未匹配站点 / 系统无账号）并提供打开 Dock 的入口。

## 6. 云端同步

### 6.1 数据流

1. 本地写入 → 标记 dirty。
2. 同步调度器（后台面板打开时）读取本地全量数据，构建快照。
3. `POST /api/sync/push` 上传快照与墓碑，服务端比较 `updatedAt` 后合并，返回新 `revision` 与服务端快照。
4. 本地按返回结果做一次安全合并：只接受更新的记录，不删除本地数据。

### 6.2 接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/health` | 健康检查，包含 SSH / DB 功能开关 |
| `GET` | `/api/sync/ping` | 校验 Token，返回当前 revision |
| `GET` | `/api/sync/state` | 取完整状态（快照 + 墓碑） |
| `POST` | `/api/sync/push` | 上传并合并，返回新 revision 与统计 |
| `GET` | `/api/sync/history?limit&before` | 版本列表 |
| `GET` | `/api/sync/history/:revision` | 指定版本快照 |

### 6.3 版本历史

- 内容有变化时自动生成版本，记录变更统计与完整加密快照。
- 默认保留最近 100 条（`DOCK_HISTORY_LIMIT`），超出清理最旧版本。
- 恢复某版本 = 用该版本替换本地数据；开启持久化时会同时覆盖云端并再记一条恢复版本。

### 6.4 冲突与边界

- 冲突判定按整条记录的 `updatedAt`，后写胜出；同一记录不同字段的并发编辑可能丢失较旧的一次。笔记编辑页额外检测远端更新并提示「覆盖保存 / 加载云端」。
- 关闭持久化期间的本地删除不会上传；重新开启后的首次同步不发送删除墓碑。
- 笔记正文单篇上限 262,144 字符，全部笔记正文合计约 6MB；超限时本地保留，云端同步报错。

## 7. SSH 终端（堡垒机）

- **票据**：扩展/Web 先用已认证的 HTTP 接口换取一次性票据（30 秒有效、绑定 `serverId` 与 Origin、单次使用），再用票据升级 WebSocket（`/api/ssh/ws`）。票据走 query 参数，客户端无法复用或伪造。
- **目标约束**：服务端只按 `serverId` 从云端快照里取连接参数，客户端不能指定 host/port/账号。
- **会话管理**：全局默认 8 条、单服务器 2 条，空闲 30 分钟断开；日志只记 serverId、结果、主机指纹与时长，不记录凭据与终端内容。
- **前端**：`@xterm/xterm` 渲染终端，自适应尺寸、断线重连、复制选中、右键粘贴；选中文本自动复制。
- **SFTP**：同一条 SSH 连接上开一个 sftp 子系统通道，文件数据仍走同一条 WebSocket（base64 分片）。可写范围就是该 SSH 账号自身的权限；在线编辑 2MB、上下行 200MB 上限由服务端强制。
- **已知限制**：不支持端口转发、多窗口分屏、会话录制与审计；不支持带口令的私钥；当前接受任意主机指纹（展示 SHA256，尚未做 known_hosts / TOFU pinning）。

## 8. 数据库工作台

- **与 SSH 同构的票据模型**：一次性票据绑定中间件 id 与 Origin，升级 `/api/db/ws` 后由服务端按 id 从快照取连接参数，协议里不存在凭据字段。
- **驱动**：PostgreSQL、MySQL/MariaDB、SQL Server、SQLite、ClickHouse。PG/MySQL 协议兼容库（TiDB、OceanBase、CockroachDB、TimescaleDB、KingbaseES 等）由原生驱动自动覆盖。
- **查询约束**：单次只允许一条 SQL，语句超时 30 秒，结果默认 500 行 / 2MB，超出截断并回传 `nextOffset` 用于翻页；`DOCK_DB_READ_ONLY=true` 时只放行查询语句。
- **单元格编辑**：按主键生成 `UPDATE ... SET 列 = ? WHERE 主键 = ?`，值走参数绑定，标识符按方言转义；无主键的表不允许编辑，空值写 `NULL`。
- **方言差异**：
  - 分页：MySQL/PG 用 `LIMIT/OFFSET`，SQL Server 用 `OFFSET/FETCH`（自动补 `ORDER BY (SELECT NULL)`），ClickHouse 走 HTTP 8123。
  - 元数据：MySQL 用 `information_schema` 与 `SHOW CREATE`，PG 用 `pg_catalog` 与 `pg_get_functiondef`，SQL Server 用 `OBJECT_DEFINITION`。
  - SQLite 跑在 worker 线程里，超时靠终止 worker；白名单目录由 `DOCK_DB_SQLITE_ROOTS` 控制；不支持子查询里带 `WITH`。
- **日志**：只记录中间件 id、方言、行数与耗时，不记录 SQL 文本与密码；驱动报错回传前会脱敏。
- 保存的查询只存在本机浏览器，不参与云端同步。

## 9. 笔记

- 编辑器基于 Milkdown Crepe（ProseMirror + remark），斜杠菜单、选中浮动工具栏、表格、代码块（CodeMirror）、KaTeX 公式。
- 块级即时渲染：输入 `# `、列表、引用等标记后立即成块，原始标记不残留；样式按思源默认主题的实测值对齐。
- 表格对齐思源：拖拽列边界调整列宽、拖拽整表移动、多选单元格合并/对齐/复制；带合并单元格或自定义列宽的表格写成 HTML `<table>` 存 Markdown，普通表格仍是管道语法。
- 行内样式：下划线 / 高亮 / 上下标写作原生 `<u>`、`<mark>`、`<sup>`、`<sub>`，颜色写作 `<span style="color: var(--b3-font-colorN)">`，与思源导出的 Markdown 互通。
- 图片：二进制存 `noteAssets` 表，正文只保留 `dock-asset:<id>` 引用；单张 2MB、单次同步图片总量 6MB。网络图片保留远程地址，不进资源表。
- 导出：单篇 Markdown / HTML（本地图片内嵌 data URL）/ 含图片时自动打包 zip；整库按「笔记本/文档.md」导出，图片统一放根目录 `assets/`。
- 首版不支持附件、双链、块引用和数据库视图。

## 10. Web 面板

- 与扩展复用同一套 Vue SPA，构建产物由服务端以静态资源下发（`DOCK_WEB_DIST`，镜像内 `/app/public`）。
- 浏览器环境没有真实 IndexedDB 持久层，使用内存实现：刷新从云端重新加载，关闭标签会丢弃尚未推送的编辑（2 秒防抖 + `pagehide` 尽力推送）。
- 登录使用 Cookie 会话（`DOCK_SESSION_DAYS`），写操作带 CSRF 头；修改管理员密钥会吊销所有会话。

## 11. 开发、测试与构建

```bash
npm install
npm run dev          # Vite HMR，输出 dist-dev/，不影响 dist/
npm run type-check
npm run build        # 扩展
npm run build:web    # 云端 Web 面板
npm test             # Vitest
npm run lint

npm --prefix server install
npm --prefix server run type-check
npm --prefix server test
npm --prefix server run build
```

- 扩展构建用 `@crxjs/vite-plugin`，manifest 由 `manifest.config.ts` 生成。
- 版本号在构建期注入为 `__APP_VERSION__`，状态栏与 manifest 保持一致。
- 测试环境（jsdom）用 Node WebCrypto 替换 `crypto.subtle`，并在调用前把参数复制成 Node Buffer，规避 Node 20 的跨 realm 校验。
- 商店素材：`node scripts/store-assets/capture.mjs`（真实扩展截图）+ `python scripts/store-assets/compose.py`（合成），产物在 `store-assets/`。

## 12. 已知限制

- 单进程 SQLite，不支持多副本水平扩展；版本历史每条存完整加密快照，笔记多时建议下调 `DOCK_HISTORY_LIMIT`（例如 20–30）。
- 笔记正文在本地 IndexedDB 中为明文，未用主密码额外加密；需要更高保密性请使用 HTTPS / 内网部署。
- 自动同步在打开的后台面板中执行；弹窗新增的数据先记为待同步，下次打开后台面板时上传。
- 多行 GFM 管表不会逐字即时转换，请用斜杠菜单插入表格或输入 `|2x2|` 快捷创建。
- Crepe 的表格、代码块等局部按钮可能仍显示英文（如 Copy、语言选择），不影响编辑。
- 云端 API Token 用主密码加密保存在本地，修改或关闭主密码后需要重新输入。
- SSH 终端与数据库工作台依赖云端同步和已解锁的保险库；服务端必须能访问目标端口，反向代理必须支持 WebSocket Upgrade。

## 13. 发布流程

发布由用户发起，未经明确许可不得打 tag 或上传 Release（见 [AGENTS.md](../AGENTS.md)）。

1. 确认版本号，更新 `package.json` 与 `package-lock.json`。
2. 跑 `type-check`、`vitest run`、`lint`、`build`、`build:web`。
3. 打包 `dist/` 为 `dist-zip/nav-portal-v<version>.zip`（用正向斜杠，附 `.sha256`）。
4. 构建服务端镜像 `docker build -t dock-cloud:<version> .`，`docker save` 后用 gzip 归档为 `dist-zip/dock-cloud-<version>.tar.gz`（附 `.sha256`）。
5. 提交 `chore(release): v<version>`，打 tag，推送 `main` 与 tag。
6. 创建 GitHub Release，上传插件 zip 与镜像 tar.gz。
