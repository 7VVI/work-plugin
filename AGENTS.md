# AGENTS.md

本文件是这个仓库对 AI 协作者（DSH / Claude / 其他 agent）的约定，优先级高于模型默认行为。

## 发布政策（硬性要求）

**未经用户明确许可，不得发布版本，也不得上传 Release。**

以下操作一律需要用户先明确同意：

- 修改版本号（`package.json`、`server/package.json`，含 `npm version`）
- 创建或推送 git tag
- 创建 / 更新 GitHub Release，或给 Release 上传任何资产
- 向 Chrome Web Store / Edge 加载项提交构建产物

以下操作不需要额外许可：

- 改代码、写文档、跑测试与本地构建
- 按用户要求提交并推送到 `main`
- 本地在 `dist-zip/` 生成压缩包（只要不上传）

需要发布时，先和用户确认三件事：**版本号、tag、要上传的资产清单**，确认后再执行。

## 提交约定

- 提交信息用中文，格式 `type(scope): 摘要`，type 取 `feat` / `fix` / `docs` / `chore` / `test` / `refactor`。
- 一个提交只做一件事；功能改动与格式化、依赖升级分开提交。

## 质量门禁

- 提交前至少运行：`npm run type-check`、`npx vitest run`。
- 影响构建的改动再运行：`npm run build`、`npm run build:web`。
- 服务端改动加上：`npm --prefix server run type-check`、`npm --prefix server test`。

## 文档约定

- `README.md` 只放概览：主要技术、主要功能、各功能特性、快速开始。
- 部署细节写 `docs/deploy-server.md`，实现细节写 `docs/technical-details.md`；README 里用链接指向它们，不要重复正文。
