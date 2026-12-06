# LearnFlow

面向大学生的课堂录音学习工具：上传音频 → 异步 ASR 转写 → LLM 抽取知识点/待办/复习卡片 → 阅读、定位播放、勾选与自评。

MVP 为单用户、本机运行；音频、转写与学习内容默认保存在本机 `storage/` 与 `data/`。

## 当前进度

**P0 决策与工程底座已落地**：

- 选型与范围决策见 [`docs/adr/0001-mvp-decisions.md`](docs/adr/0001-mvp-decisions.md)；
- pnpm workspace、TypeScript strict、ESLint、Prettier、EditorConfig；
- GitHub Actions 质量门禁（typecheck / lint / build / test）；
- server / web / shared 三个 workspace 包的最小可构建骨架；
- `apps/*/.env.example` 环境变量模板；
- 远端 `dev` 已建立；分支保护规则见 [`docs/repo-governance.md`](docs/repo-governance.md)，需仓库管理员在 GitHub 设置中开启。

P1 将接入共享 DTO、Prisma schema/migration、Express 健康检查、AntD 布局与路由。完整排期见 [`docs/developments.md`](docs/developments.md)。

## 环境要求

| 项      | 版本                                 |
| ------- | ------------------------------------ |
| Node.js | `>=22.12.0`（本机验证 24.17.0）      |
| pnpm    | `11.9.0`（由 `packageManager` 固定） |
| 终端    | Windows Terminal + PowerShell        |
| 编辑器  | Trae                                 |

不要混用 npm/yarn，不要提交 `package-lock.json`。

## 快速开始

在仓库根目录执行：

```powershell
pnpm install
Copy-Item apps/server/.env.example apps/server/.env
Copy-Item apps/web/.env.example apps/web/.env

pnpm typecheck
pnpm lint
pnpm build
pnpm dev
```

`pnpm dev` 在 P0 阶段只启动前端壳（<http://localhost:5173>）；P1 接入后端后同时启动前后端。

## 常用脚本

| 命令                                        | 说明                             |
| ------------------------------------------- | -------------------------------- |
| `pnpm dev`                                  | 并行启动各包的 dev 脚本          |
| `pnpm build`                                | 按依赖顺序构建全部 workspace     |
| `pnpm typecheck`                            | 全量 TypeScript 检查             |
| `pnpm lint`                                 | ESLint 检查                      |
| `pnpm test`                                 | 运行各包测试（P1 起接入 Vitest） |
| `pnpm format`                               | Prettier 写入格式                |
| `pnpm format:check`                         | Prettier 检查格式                |
| `pnpm --filter @learnflow/web dev`          | 只启动前端                       |
| `pnpm --filter @learnflow/server typecheck` | 只检查后端                       |

## 目录结构

```text
LearnFlow/
├─ apps/
│  ├─ web/          # React + Vite + AntD + TailwindCSS + TanStack Query
│  └─ server/       # Express + TypeScript + Prisma（P1 接入）
├─ packages/
│  └─ shared/       # 前后端共享 DTO、错误码、枚举
├─ docs/
│  ├─ adr/          # 架构决策记录
│  ├─ requirements/ # 需求规格、DFD、ER 图
│  └─ prototype/    # 界面原型
├─ storage/         # 上传音频（gitignore）
└─ data/            # SQLite 文件（gitignore）
```

## 数据与密钥

- 真实 `.env` 永不入库；只提交 `.env.example`。
- ASR / LLM 密钥只从服务端 `process.env` 读取，不进入前端 bundle、日志与错误响应。
- `storage/`、`data/`、`*.db` 均被 gitignore。
- 日志不得记录音频内容、转写全文或卡片内容。

## 分支与提交

- `main` 只保留可发布版本；`dev` 为集成分支；
- 功能/修复/杂项从 `dev` 切出，PR 回 `dev`，Squash merge；
- 禁止直接向 `main`、`dev` 提交与 force push；
- 提交信息使用 Conventional Commits，例如 `feat(recording): 支持音频上传与建档`。

当前仓库的远端配置见 `git remote -v`；分支保护与 PR 规则需在 GitHub 仓库设置中启用。

## 相关文档

- [三周 MVP 开发计划](docs/developments.md)
- [软件需求规格说明书](docs/requirements/03-软件需求规格说明书.md)
- [ER 图与数据模型](docs/requirements/02-ER图.md)
- [数据流图](docs/requirements/01-数据流图.md)
- [MVP 决策记录](docs/adr/0001-mvp-decisions.md)
