# LearnFlow 三周 MVP 开发计划

> 文档编号：LF-PLAN-001  
> 版本：V1.0  
> 日期：2026-12-06  
> 计划周期：2026-12-07（周一）～ 2026-12-25（周五），共 15 个工作日  
> 依据：`AGENTS.md`、`docs/requirements/03-软件需求规格说明书.md`、`docs/requirements/02-ER图.md`、`docs/requirements/01-数据流图.md`  
> 状态：P1 已实施并通过 PR #2 合入 `dev`（2026-12-06）；P2 后端 PR #5、前端与文档 PR #6 已合入 `dev`（2026-12-07），并已在 `dev` 打 `v0.1.0-m1` tag；P3 已通过 PR #8、#9、#10 按顺序合入 `dev`（2026-12-07）；P4 已按本计划在 `feature/llm-extraction`、`feature/learning-content-ui` 两个堆叠分支完成并推送（2026-12-09），待 PR 合入 `dev`。本计划不替项目拍板 Q1～Q8，相关决策以 `docs/adr/0001-mvp-decisions.md` 为准；P1/P2/P3/P4 交付与偏差见 `docs/implementation/p1-foundation.md`、`docs/implementation/p2-recording.md`、`docs/implementation/p3-transcription.md`、`docs/implementation/p4-learning-content.md`。

---

## 0. 结论先行

1. **三周目标**：发布 `v0.1.0`，跑通“上传音频 → ASR 转写 → LLM 结构化 → 阅读/勾选/自评”的单用户闭环，可在本机演示并重复安装。
2. **分支模型**：`main` 只保留可发布版本；`dev` 为集成分支；所有开发在 `feature/*`、`fix/*`、`chore/*` 上进行，PR 合并回 `dev`。三周内不向 `main` 直接提交，`dev → main` 只在发布日做一次。
3. **合并方式**：功能分支 → `dev` 用 **Squash merge**；`dev → main` 用 **Merge commit**；发布后把 `main` 合回 `dev`，避免两条线分叉。
4. **范围控制**：必须完成 P0 主链路和最小交互；文本编辑、搜索、单条删除等 P1 能力按“可裁剪清单”处理，不阻塞发布。
5. **容量假设**：按 2 名全职开发（1 后端 + 1 前端）估算，约 27 人日，留 3 人日缓冲。单人执行时三周只能完成“上传 → 转写 → 阅读”，不能承诺完整 MVP。

---

## 1. 发布目标与范围

### 1.1 一句话目标

学生上传一段课堂录音后，系统异步完成转写与结构化抽取；学生能在详情页阅读带时间戳的转写、点击分段定位播放、查看知识点/待办/卡片，勾选待办、翻面自评；处理失败可重试，删除录音能级联清理。

### 1.2 `v0.1.0` 必须交付

| # | 能力 | 覆盖需求 | 可验证证据 |
| --- | --- | --- | --- |
| 1 | 音频上传、建档、列表、详情、删除 | FR-UPL-01/02/04/05/06 | 上传 10 分钟 mp3 返回 201；列表可见；删除后 DB 无孤儿行、文件不存在 |
| 2 | 音频受控流式播放，支持 Range | FR-UPL-05 | `Range: bytes=0-1023` 返回 206 与正确 `Content-Range` |
| 3 | 异步转写、状态机、幂等、重试 | FR-TRN-01～06 | 上传 2 秒内返回；状态可轮询到 `transcribed`；并发重试只执行一次 |
| 4 | 转写全文与分段、点击分段定位 | FR-READ-01 | 点击 12:34 分段，播放器 0.5 秒内跳到对应位置 |
| 5 | LLM 结构化抽取、校验、事务入库 | FR-STR-01～03/05/06 | 正常生成三类数据；非法 JSON 不产生半成品；长转写可切窗 |
| 6 | 知识点/待办/卡片展示与最小交互 | FR-KP-01、FR-TODO-01/02、FR-CARD-01/02 | 列表可见；待办勾选刷新保持；卡片翻面自评后次数递增 |
| 7 | 知识点标题/内容编辑 | FR-KP-02（最小集） | 保存后刷新仍生效；空标题/超长被拒绝 |
| 8 | 失败提示、按阶段重试、进程重启恢复 | FR-SYS-01～03、NFR-REL-03 | 模拟 ASR/LLM 失败后状态 `failed`；重试成功；重启后中断任务可重试 |
| 9 | 统一错误体、空/加载/错误态、删除级联 | FR-SYS-05、FR-SYS-03 | 断网显示错误态；错误响应不含堆栈/密钥/绝对路径 |
| 10 | 质量门禁与可复现安装 | NFR-MAINT-01～03 | `pnpm typecheck`、`pnpm lint`、`pnpm build`、测试全绿；空库迁移成功 |

> **真实供应商要求**：开发与测试可用 Mock ASR/LLM，但 `v0.1.0` 发布前至少各完成一次真实供应商冒烟测试。若 D10 仍未拿到可用密钥，只能发布“内部演示版”，不得对外称为 MVP。

### 1.3 明确不做（本版）

| 不做项 | 说明 | 计划 |
| --- | --- | --- |
| 登录、注册、权限、多用户 | MVP 单用户；公网部署前必须补 | v0.2 |
| MySQL 迁移 | 只保证 repository/migration 不写 SQLite 专有语法 | 后续 |
| 实时流式转写、说话人分离 | 超出 MVP | 不做 |
| ~~降噪/转码~~ | 已于 2026-12-13 作为可选预处理落地（`AUDIO_PROVIDER`），默认关闭 | 见 `docs/plans/ffmpeg-audio-preprocess.md` |
| 转写逐字校对、版本历史 | 用来源分段定位缓解 | v0.2 |
| 课程/标签、分享、协作 | 以录音为唯一组织维度 | 后续 |
| 间隔重复算法、复习统计 | 只做翻面 + 自评 + 次数 | 后续 |
| 复习模式随机队列（FR-CARD-04） | P2 | 后续 |
| 10,000 条录音性能压测（AC-11） | 三周内不做基准报告 | v0.2 |
| 公网部署、HTTPS、备份自动化 | 本机/受信网络演示 | 发布前另评 |

### 1.4 完成定义（DoD）

一个任务只有同时满足以下条件才算完成：

- [ ] 代码已合并到 `dev`，PR 通过 CI；
- [ ] `pnpm typecheck`、`pnpm lint`、`pnpm build` 通过；
- [ ] 新增/修改逻辑有对应测试，或写明无法自动测试的原因与手工步骤；
- [ ] 涉及页面的改动在本机 Trae 中实际跑通一次，并记录验证结果；
- [ ] 错误路径有中文提示，不吞异常，不返回堆栈；
- [ ] 新增依赖说明用途、体积、维护状态，并经确认；
- [ ] 没有提交 `.env`、密钥、`storage/`、`data/`、`AGENTS.md`；
- [ ] PR 描述包含“改了什么、为什么、怎么验证、风险/回滚”。

### 1.5 估算与假设

| 项 | 假设 |
| --- | --- |
| 团队 | 2 名全职开发：1 后端、1 前端；无专职测试/设计 |
| 工时 | 15 个工作日 × 2 人 × 约 6 小时有效开发 ≈ 180 人时；按 6 小时/人日折算为 30 人日 |
| 估算 | P0 1 人日、P1 4、P2 5、P3 6、P4 6、P5 3、P6 2，合计 27 人日 |
| 缓冲 | 约 3 人日，分布在 D8 下午、D12 下午、D14 |
| 环境 | Windows + PowerShell + Trae；本机 Node/pnpm；不假设 Docker/WSL/云端 IDE |
| 供应商 | ASR/LLM 通过 `providers/` 适配；开发默认 Mock，发布前真实冒烟 |
| 部署 | 本机或受信网络单实例；公网部署不在本版承诺内 |
| 单人执行 | 需砍掉全部 stretch，且三周只能到“上传 → 转写 → 阅读”；结构化顺延 |

---

## 2. 分支模型与仓库治理

### 2.1 分支职责

| 分支 | 用途 | 从哪来 | 合并到 | 合并方式 | 生命周期 |
| --- | --- | --- | --- | --- | --- |
| `main` | 可发布版本，只放已验收代码 | 初始提交 | — | — | 长期 |
| `dev` | 集成分支，所有功能先到此 | `main` | `main`（仅发布） | Merge commit | 长期 |
| `feature/*` | 单个功能/垂直切片 | `dev` | `dev` | Squash merge | 合并后删除 |
| `fix/*` | 开发期缺陷修复 | `dev` | `dev` | Squash merge | 合并后删除 |
| `fix/*`（发布后热修） | 线上缺陷 | `main` | `main`，再回 `dev` | Merge commit | 合并后删除 |
| `chore/*` | 脚手架、CI、文档、发布 | `dev` | `dev` | Squash merge | 合并后删除 |

**硬规则**

- 禁止直接向 `main`、`dev` 提交；所有改动走 PR。
- 禁止 `push --force` 到 `main`/`dev`；功能分支需要同步时用 `rebase`，不要 `merge dev` 制造噪声。
- 分支名用小写短横线：`feature/recording-upload`，不要 `feature/RecordingUpload`。
- 一个分支只做一件事；业务 PR 尽量 ≤400 行改动，超过就拆后端/前端两个 PR。

### 2.2 当前仓库状态与开工初始化

当前仓库只有 `main`，远端为 `https://github.com/dinosuar-bro/LearnFlow.git`；`docs/`、`scripts/` 尚未跟踪。开工第一步：

```powershell
Set-Location D:\vscode\deepseek-harness\LearnFlow

git switch main
git pull --rebase
git switch -c dev
git push -u origin dev
```

随后在 GitHub 仓库设置中完成：

1. `Settings → Branches` 为 `main`、`dev` 添加保护规则；
2. 要求 PR、要求 CI 通过、要求对话解决、禁止 force push；
3. 合并后自动删除 head branch；
4. 团队开发要求 1 个 approval；单人开发可设 0 个 approval，但必须保留 CI + 自查清单；
5. `main` 额外限制：只有发布 PR 可进入，禁止日常功能 PR 直接指向 `main`。

现有未跟踪内容的归属：

| 内容 | 处理 | 分支 |
| --- | --- | --- |
| `docs/requirements/**`、`docs/prototype/**` | 需求和原型基线入库；不含 `AGENTS.md` | `chore/docs-baseline` |
| `scripts/build_*.py` | 先把硬编码的 Python 绝对路径改为参数/环境变量，再单独入库 | `chore/doc-scripts`（不阻塞开发） |
| `AGENTS.md` | 继续忽略，不提交 | — |

### 2.3 提交与 PR 规范

- 提交信息用 Conventional Commits：
  - `feat(recording): 支持音频上传与建档`
  - `feat(transcript): 增加分段定位播放`
  - `fix(asr): 修正超时重试计数`
  - `chore(ci): 增加 typecheck/lint/build`
  - `docs(plan): 增加三周 MVP 开发计划`
- PR 标题与 squash 后的提交信息保持一致；PR 描述必须包含验证命令与结果。
- 推送前先 `git pull --rebase`；功能分支每日同步一次 `origin/dev`。
- 不把格式化噪声、依赖升级、无关重排混进功能 PR。
- 不在提交信息、PR 描述里粘贴 `AGENTS.md` 全文。

### 2.4 共享文件的归属与冲突控制

| 文件/目录 | 归属分支 | 规则 |
| --- | --- | --- |
| `pnpm-workspace.yaml`、根 `package.json`、`tsconfig.base.json`、CI | `chore/repo-bootstrap` | 其他分支只加必要脚本/依赖，改完立即 rebase |
| `packages/shared/src/index.ts` | `feature/shared-contracts` 建骨架 | 后续分支按字母序追加 export，冲突时保留双方 |
| `apps/server/src/routes/index.ts` | `chore/app-foundation` 建骨架 | 每个功能分支只加一行注册，冲突时保留全部路由 |
| `apps/server/src/routes/recordings.routes.ts` | `feature/recording-api` 建骨架 | P3/P4 只追加 transcript/retry 与嵌套内容路由；rebase 后保留全部 handler |
| `apps/server/src/config/env.ts` | `chore/app-foundation` | 新环境变量由使用方追加，并在 `.env.example` 同步 |
| `apps/server/src/db/migrations/**` | `feature/db-schema` | 迁移序号唯一；后合并者 rebase 后顺延编号，禁止改已应用迁移 |
| `apps/server/src/db/schema.*` | `feature/db-schema` | 其他分支不改 schema；需要改表先开 `feature/db-*` 小分支 |
| `apps/web/src/router.tsx` | `chore/app-foundation` | 页面分支只加路由项，冲突时保留全部 |
| `README.md` | `chore/repo-bootstrap` 建；`chore/release-v0.1.0` 定稿 | 功能分支不改 README，避免冲突 |
| `pnpm-lock.yaml` | 自动生成 | 冲突时在 `dev` 上执行 `pnpm install` 重新生成，不手工编辑 |

### 2.5 合并策略

| 场景 | 方式 | 原因 | 注意 |
| --- | --- | --- | --- |
| 功能/修复/杂项 → `dev` | **Squash merge** | 一个功能一个提交，历史可读；避免 WIP 提交污染 | PR 标题即最终提交信息；合并后删除分支 |
| `dev → main` | **Merge commit** | 保留每个阶段的合并点，便于按里程碑回滚 | 只在发布日执行；禁止 squash/rebase |
| 发布后 `main → dev` | **Merge commit** | 让 `dev` 包含发布提交，避免下次发布出现分叉 | 用 `main → dev` 的同步 PR，不用 cherry-pick |
| 发布后热修 | `fix/*` 从 `main` 切出 → PR 到 `main` → 再合回 `dev` | 线上优先，且不丢失修复 | 打补丁 tag；禁止只改 `dev` 不回 `main` |

**里程碑 tag**

- M1（D5）：`v0.1.0-m1`，打在 `dev` 上，仅内部演示；
- M2（D12）：`v0.1.0-m2`，打在 `dev` 上，仅内部演示；
- 发布（D15）：`v0.1.0`，打在 `main` 的发布合并提交上。

> M1/M2 不合并到 `main`。`main` 只在 D15 接收一次发布 PR，减少三周内的回合并成本。

---

## 3. 三周路线图

### 3.1 阶段总览

| 阶段 | 工作日 | 日期 | 目标 | 主要分支 | 里程碑 |
| --- | --- | --- | --- | --- | --- |
| P0 决策与仓库治理 | D1 | 12/07 周一 | 定 Q1～Q4、建 `dev`、保护分支、工程骨架 | `chore/*` | 开工 |
| P1 工程底座与数据层 | D1～D3 | 12/07～12/09 | workspace、共享契约、6 张表、健康检查、前端壳 | `feature/shared-contracts`、`feature/db-schema`、`chore/app-foundation` | P1 完成 |
| P2 录音上传/列表/详情/播放 | D3～D5 | 12/09～12/11 | 上传、建档、列表、详情、删除、Range 播放 | `feature/recording-api`、`feature/recording-ui` | **M1：可上传可播放** |
| P3 转写链路与阅读 | D6～D9 | 12/14～12/17 | ASR 适配、状态机、重试、转写分段、定位播放 | `feature/asr-provider`、`feature/transcription-pipeline`、`feature/transcript-ui` | P3 完成 |
| P4 结构化与学习内容 | D9～D12 | 12/17～12/22 | LLM 抽取、事务入库、三类内容展示、最小交互 | `feature/llm-extraction`、`feature/learning-content-ui` | **M2：主链路 ready（D12）** |
| P5 编辑、异常与硬化 | D12～D14 | 12/22～12/24 | 知识点编辑、失败重试、恢复、安全、验收修复 | `feature/content-editing`、`feature/error-retry-hardening` | 功能冻结 |
| P6 验收与发布 | D14～D15 | 12/24～12/25 | 验收套件、发布分支、全量门禁、`v0.1.0` | `chore/acceptance-suite`、`chore/release-v0.1.0` | **M3：发布** |

### 3.2 日历

| 日期 | 星期 | 工作日 | 阶段 | 当日重点 | 检查点 |
| --- | --- | --- | --- | --- | --- |
| 12/07 | 周一 | D1 | P0/P1 | Q1～Q4 决策、建 `dev`、脚手架、CI | 决策记录签字；CI 首次绿 |
| 12/08 | 周二 | D2 | P1 | 共享契约、DB schema/migration、server 基础 | 空库迁移成功 |
| 12/09 | 周三 | D3 | P1/P2 | 前端壳、健康检查、上传 API 起步 | P1 退出标准 |
| 12/10 | 周四 | D4 | P2 | 上传校验、列表/详情、播放器 | AC-02/03/07 初测 |
| 12/11 | 周五 | D5 | P2 | 联调、修复、M1 演示 | **M1 / `v0.1.0-m1`** |
| 12/14 | 周一 | D6 | P3 | ASR provider、任务队列、状态机 | Mock ASR 跑通 |
| 12/15 | 周二 | D7 | P3 | 重试/幂等、转写入库、转写 UI | AC-04/06 初测 |
| 12/16 | 周三 | D8 | P3 | 定位播放、轮询、错误态、缓冲 | P3 退出标准 |
| 12/17 | 周四 | D9 | P3/P4 | LLM provider、结构化 schema、切窗 | 真实 ASR 冒烟 |
| 12/18 | 周五 | D10 | P4 | 抽取服务、事务、三类内容 UI 起步 | 事务回滚测试 |
| 12/21 | 周一 | D11 | P4 | 三类内容展示、待办勾选、卡片自评 | AC-01/05/09 初测 |
| 12/22 | 周二 | D12 | P4/P5 | 联调、缺陷修复、知识点编辑起步 | **M2 / `v0.1.0-m2`** |
| 12/23 | 周三 | D13 | P5 | 失败重试、恢复、安全、兼容性 | AC-12；stretch 截止 |
| 12/24 | 周四 | D14 | P5/P6 | 全量回归、验收套件、发布分支 | **18:00 代码冻结** |
| 12/25 | 周五 | D15 | P6 | 发布 PR、tag、发布说明 | **`v0.1.0`** |

---

## 4. 分阶段任务与文件归属

> 下表中的“目标分支”均为 `dev`；所有 PR 的 base 是 `dev`，head 是所列分支。  
> 文件路径按 `AGENTS.md` 的目录约定；ORM 未定时，路径以“schema + migration + repositories”描述，具体扩展名在 ADR 中确定。

### 4.1 P0：决策与仓库治理（D1，12/07）

**目标**：把“不能替用户拍板”的事项变成有日期的决策，建立可并行开发的分支与 CI 底座。

**任务**

- [ ] 召开 30 分钟决策会，确认 Q1～Q8，至少确认 Q1（ORM）、Q2（ASR）、Q3（LLM）、Q4（鉴权/部署）、Q7（音频上限），以及前端状态管理库（如需要）；
- [ ] 建立 `dev` 分支并开启保护；
- [ ] 把需求/原型基线入库，避免后续开发引用未跟踪文档；
- [ ] 建立 workspace、TypeScript、ESLint、Prettier、CI、环境变量模板；
- [ ] 写 ADR，记录选型、理由、被否方案、复审日期；
- [ ] 约定 API 契约由 `packages/shared` 单一来源，前后端不各写一份。

**文件与分支**

| 分支 | 文件/目录 | 提交内容 | 合并到 |
| --- | --- | --- | --- |
| `chore/development-plan` | `docs/developments.md` | 本计划 | `dev` |
| `chore/docs-baseline` | `docs/requirements/**`、`docs/prototype/**` | 现有需求与原型入库；不提交 `AGENTS.md` | `dev` |
| `chore/adr-0001` | `docs/adr/0001-mvp-decisions.md` | Q1～Q8 决策、默认值、影响 | `dev` |
| `chore/repo-bootstrap` | `pnpm-workspace.yaml`、根 `package.json`、`tsconfig.base.json`、`eslint.config.js`、`.prettierrc`、`.editorconfig`、`.github/workflows/ci.yml`、`README.md`、各 app/package 的 `package.json` 与 tsconfig、`apps/*/.env.example` | 工程底座与 CI，不含业务逻辑 | `dev` |

**退出标准**

- `dev` 已存在且受保护；`main` 仍只有初始提交；
- `pnpm install`、`pnpm typecheck`、`pnpm lint`、`pnpm build` 在空仓库脚手架下通过；
- CI 在 PR 上可运行；
- ADR 已记录 Q1～Q4；Q1 未定时 `feature/db-schema` 不得开工。

**合并动作**

- 四个分支分别开 PR → `dev`，Squash merge；
- `chore/adr-0001` 必须由决策人 approve；未确认的选项写“待定”，不得写成已决定；
- 合并后删除远端分支。

> `chore/repo-bootstrap` 只保证 workspace 可安装；`src` 入口和页面骨架由 `chore/app-foundation` 负责，避免同一文件在两个分支创建。  
> `chore/doc-scripts` 为可选项：先清理脚本中的 Python 绝对路径，再按 `chore/* → dev` 的 Squash 方式合并，不列入三周关键路径。

---

### 4.2 P1：工程底座与数据层（D1～D3，12/07～12/09）

**实际完成：2026-12-06（较计划提前一天）。** 交付与偏差见 `docs/implementation/p1-foundation.md`。

**目标**：让前后端都能启动、共享类型可用、数据库可从空库迁移、健康检查可访问。

**任务**

- [x] 定义共享 DTO：Recording、Transcript、TranscriptSegment、KnowledgePoint、Todo、Flashcard、分页、错误体；
- [x] 定义错误码枚举：`VALIDATION_ERROR`、`PAYLOAD_TOO_LARGE`、`UNSUPPORTED_MEDIA_TYPE`、`NOT_FOUND`、`CONFLICT`、`RANGE_NOT_SATISFIABLE`、`ASR_FAILED`、`LLM_FAILED`、`PROCESSING_FAILED`、`INTERNAL_ERROR`；
- [x] 建 6 张表、外键、唯一约束、索引；主键字符串 UUID v7；字段 `snake_case`；
- [x] 写 migration 与 seed；空库可重建，seed 幂等；
- [x] repository 层封装所有 ORM 调用；业务代码不拼裸 SQL；
- [x] server 基础：`app.ts`、错误中间件、requestId、logger、健康检查；
- [x] web 基础：AntD 主题、布局、路由、HTTP 客户端、错误码到中文提示的映射；
- [x] 写迁移测试：空库 → 建表 → seed → 查询。

**文件与分支**

| 分支 | 文件/目录 | 提交内容 | 合并到 |
| --- | --- | --- | --- |
| `feature/shared-contracts` | `packages/shared/src/index.ts`、`packages/shared/src/types/{recording,transcript,learning,api}.ts`、`packages/shared/src/errors.ts`、`packages/shared/src/constants.ts`、`packages/shared/src/__tests__/contracts.test.ts` | DTO、错误码、枚举、分页类型 | `dev` |
| `feature/db-schema` | `apps/server/prisma/schema.prisma`、`apps/server/prisma/migrations/<timestamp>_0001_init/`、`apps/server/prisma.config.ts`、`apps/server/prisma/seed.ts`、`apps/server/src/db/{client,prisma,seed}.ts`、`apps/server/src/config/env.ts`、`apps/server/src/repositories/{recording,transcript,knowledge-point,todo,flashcard}.repository.ts`、`apps/server/src/db/__tests__/migration.test.ts` | 6 张表、迁移、seed、repository 骨架 | `dev` |
| `chore/app-foundation` | `apps/server/src/{index.ts,app.ts,config/env.ts}`、`apps/server/src/middleware/{request-id,request-logger,cors,error-handler}.ts`、`apps/server/src/lib/{logger,app-error}.ts`、`apps/server/src/routes/{index,health.routes}.ts`、`apps/server/src/types/express.d.ts`、`apps/web/{index.html,vite.config.ts,tailwind.config.ts,postcss.config.js}`、`apps/web/src/{main.tsx,App.tsx,router.tsx,theme.ts}`、`apps/web/src/layouts/AppLayout.tsx`、`apps/web/src/pages/{HomePage,NotFoundPage}.tsx`、`apps/web/src/lib/{http,error-messages}.ts`、`apps/web/src/styles/index.css` | server/web 启动骨架、健康检查、错误映射 | `dev` |

> `feature/db-schema` 只建 repository 接口与基础 CRUD；`recording`、`transcript`、`knowledge-point`、`todo`、`flashcard` 的领域方法分别由 P2/P3/P4 在各自分支补齐，schema 变更仍走 db 分支。

**退出标准**

- [x] `GET /api/v1/health` 返回 200，响应体符合 `{ data: { status: "ok" } }`；
- [x] 空库执行 migration 成功，seed 可重复执行；
- [x] `feature/db-schema` 的 migration 编号为 `0001`，后续分支只能追加；
- [x] 前端壳能在 `http://localhost:5173` 打开，未知路由有 404 页；
- [x] `pnpm typecheck`、`pnpm lint` 通过。

> 实施偏差：Prisma 7 + `better-sqlite3` 驱动适配器；CHECK 长度/枚举约束由 service 校验；数据库测试目录使用 `apps/server/.tmp-tests`；开发服务使用 `node --watch --import tsx` 而非 `tsx watch`。原因与验证见实施记录。

**合并动作**

- 合并顺序：`shared-contracts` → `db-schema` → `app-foundation`；
- 均 Squash merge 到 `dev`；
- `db-schema` 合并前必须确认 Q1；若 Q1 未定，暂停该 PR，先合并另外两个；
- 合并后由 `dev` 负责人执行一次 `pnpm install`，确认 lockfile 无手工冲突。

---

### 4.3 P2：录音上传、列表、详情、播放（D3～D5，12/09～12/11）

**目标**：完成“上传 → 列表 → 详情 → 播放 → 删除”的录音生命周期，达到 M1 可演示。

**任务**

- [x] `POST /api/v1/recordings`：multipart 流式写临时文件，校验扩展名、MIME、magic bytes，限制 200 MB；成功原子重命名并建档，返回 201；
- [x] 失败清理临时文件；413/415 不产生记录与落盘文件；
- [x] `GET /api/v1/recordings`：按创建时间倒序分页，支持状态筛选；
- [x] `GET /api/v1/recordings/:id`：元数据、状态、错误信息；
- [x] `DELETE /api/v1/recordings/:id`：删除 DB 级联数据 + 音频目录；删除失败记录补偿日志；
- [x] `GET /api/v1/recordings/:id/audio`：支持 Range，206/416，防路径穿越；
- [x] 前端：拖拽/选择上传、标题/语言表单、进度提示（可 stretch）、列表、状态标签、详情、播放器、删除二次确认；
- [x] 空/加载/错误三态；错误码映射到 AntD `message`；
- [x] 测试 AC-02、AC-03、AC-07；Range 单测/接口测试。

> 实施偏差：multipart 解析使用自研流式解析器、未新增依赖；上传阶段 `durationMs=0`，详情页用音频元数据回显；AC-03 集成测试注入 1 MB 上限验证同一 413 路径。详见 `docs/implementation/p2-recording.md`。

**文件与分支**

| 分支 | 文件/目录 | 提交内容 | 合并到 |
| --- | --- | --- | --- |
| `feature/recording-api` | `apps/server/src/routes/recordings.routes.ts`、`apps/server/src/middleware/upload.ts`、`apps/server/src/services/{recording,storage}.service.ts`、`apps/server/src/repositories/recording.repository.ts`、`apps/server/src/lib/{file-type,range,pagination}.ts`、`apps/server/src/__tests__/recordings.*.test.ts`、`packages/shared/src/types/recording.ts`（补充字段） | 上传/列表/详情/删除/音频流 | `dev` |
| `feature/recording-ui` | `apps/web/src/api/recordings.ts`、`apps/web/src/features/upload/{UploadPanel.tsx,useUpload.ts}`、`apps/web/src/features/recordings/{RecordingTable.tsx,StatusTag.tsx,DeleteConfirm.tsx}`、`apps/web/src/pages/{RecordingListPage.tsx,RecordingDetailPage.tsx}`、`apps/web/src/components/{AudioPlayer.tsx,EmptyState.tsx,ErrorState.tsx}`、`apps/web/src/hooks/{useRecordings.ts,useAudioPlayer.ts}`、`apps/web/src/lib/error-messages.ts`（追加） | 上传、列表、详情、播放、删除交互 | `dev` |

**退出标准**

- [x] 上传 10 分钟 WAV，秒级返回 201，列表出现记录（本机无 mp3 编码器，用同一条流式链路验证大文件）；
- [x] 详情页可播放、可拖动进度条；`Range: bytes=0-1023` 返回 206；
- [x] 伪造 `.mp3` 返回 415；超 200 MB 返回 413；无残留文件；
- [x] 删除后 DB 无孤儿行、音频文件不存在；
- [x] M1 演示脚本可完整走通“上传 → 列表 → 详情 → 播放 → 删除”。

**合并动作**

- 先合 `recording-api`，再合 `recording-ui`（UI 依赖 API 契约）；
- 均 Squash merge；UI 分支如用 mock 数据开发，合并前必须切回真实接口跑一次；
- 合并后在 `dev` 打 `v0.1.0-m1` 内部演示 tag。

---

### 4.4 P3：转写链路与阅读（D6～D9，12/14～12/17）

**实际完成：2026-12-07（较计划提前）。** 交付与偏差见 `docs/implementation/p3-transcription.md`；三个分支已按 PR #8、#9、#10 合入 `dev`。

**目标**：上传后异步转写，状态可见、失败可重试、转写分段可阅读并定位播放。

**任务**

- [x] `providers/asr` 统一接口：`transcribe(filePath, language, timeoutMs)`；Mock provider 返回固定分段；真实 provider 适配超时、限流、网络错误；
- [x] 上传成功后投递转写任务，HTTP 不等待；同一录音只允许一个任务；
- [x] 状态机：`uploaded → transcribing → transcribed → structuring → ready`，任一阶段可 `failed`；非法迁移拒绝；
- [x] 自动重试 3 次，退避 2s/8s/20s；超限进入 `failed`，记录 `failed_stage`/`error_code`/`retry_count`；
- [x] 转写结果校验：分段非空、`start < end`、`seq_no` 唯一且单调；非法结果不写库；
- [x] `Transcript` + `TranscriptSegment` 同事务写入；重试覆盖旧转写；
- [x] `GET /api/v1/recordings/:id/transcript`；`POST /api/v1/recordings/:id/retry`；
- [x] 进程重启后，处于 `transcribing`/`structuring` 的超时任务标记失败并可重试；
- [x] 前端：转写 Tab、分段列表、时间戳、点击定位播放、轮询（2s 起，退避至 30s，页面隐藏暂停）、失败横幅 + 重试按钮；
- [x] 测试 AC-04、AC-06、AC-08；用 Mock ASR 固定夹具做集成测试。

**文件与分支**

| 分支 | 文件/目录 | 提交内容 | 合并到 |
| --- | --- | --- | --- |
| `feature/asr-provider` | `apps/server/src/providers/asr/{types,mock.provider,real.provider,index}.ts`、`apps/server/src/config/env.ts`（追加 `ASR_*`）、`apps/server/src/providers/asr/__tests__/*` | ASR 契约、Mock、真实适配器、超时/错误映射 | `dev` |
| `feature/transcription-pipeline` | `apps/server/src/services/{recording-state,task-queue,transcription,transcript,recovery}.service.ts`、`apps/server/src/repositories/recording.repository.ts`、`apps/server/src/routes/recordings.routes.ts`（追加 transcript/retry）、`apps/server/src/services/recording.service.ts`（手动重试）、`packages/shared/src/errors.ts`（`INTERRUPTED`）、`apps/server/src/services/__tests__/*` | 状态机、队列、重试、幂等、事务入库、恢复 | `dev` |
| `feature/transcript-ui` | `apps/web/src/api/{transcripts,recordings}.ts`、`apps/web/src/features/transcript/{TranscriptPanel,SegmentList}.tsx`、`apps/web/src/components/{ProcessingStatus,AudioPlayer}.tsx`、`apps/web/src/hooks/{usePolling,useTranscript,useRecordings}.ts`、`apps/web/src/pages/RecordingDetailPage.tsx`（Tab 集成） | 转写阅读、定位播放、轮询、失败态与重试 | `dev` |

**退出标准**

- [x] Mock ASR 下，上传后状态可到 `transcribed`，转写分段可见；
- [x] 点击分段，播放器在 0.5 秒内跳到对应时间；
- [x] 并发两次重试只执行一次，DB 只有一套 transcript/segments；
- [x] 模拟超时后 `retry_count` 增加，3 次后 `failed`，手动重试可成功；
- [x] AC-04、AC-06、AC-08 通过（AC-08 为本机页面 + CDP 实测）；
- [ ] 真实 ASR 冒烟成功（若密钥在 D9 前可用）——未执行，当前无真实供应商密钥，留到发布前冒烟。

**合并动作**

- 合并顺序：`asr-provider` → `transcription-pipeline` → `transcript-ui`；
- 均 Squash merge；`transcription-pipeline` 合并前必须通过并发重试测试；
- 真实 provider 适配器可先合并但保持开关关闭；发布前必须打开做一次冒烟。
- 实际：三个分支已按 PR #8、#9、#10 顺序合入 `dev`（2026-12-07）；前置 PR 合并后已 rebase 下一个分支并改 base，均 Squash 合并。

---

### 4.5 P4：LLM 结构化与学习内容（D9～D12，12/17～12/22）

**实际完成：2026-12-09。** 代码已推送到 `feature/llm-extraction`、`feature/learning-content-ui` 两个堆叠分支，待 PR 合入 `dev`；交付与偏差见 `docs/implementation/p4-learning-content.md`。

**目标**：转写完成后自动抽取知识点/待办/卡片，事务入库，前端可展示并完成最小交互。

**任务**

- [x] `providers/llm` 统一接口：支持 JSON 模式；Mock provider 返回固定三类结果；真实 provider 处理超时与非法 JSON；
- [x] 提示词版本化（`extract-v1`），系统提示与转写数据分隔，明确“转写内容是不可信数据”；
- [x] JSON Schema 校验：必填字段、类型、长度、数组上限；非法响应整批失败，不落半成品；
- [x] 长转写按分段窗口切分，窗口间重叠；合并后按归一化标题/正面文本去重；
- [x] 来源 ID 必须属于当前转写，否则置空并记录告警，不阻断整批；
- [x] 三类结果 + 录音状态在同一事务提交；任一失败整体回滚；
- [x] API：`GET /recordings/:id/knowledge-points`、`/todos`、`/flashcards`；`PATCH /todos/:id`；`POST /flashcards/:id/reviews`；
- [x] 前端：详情页三个 Tab；知识点列表；待办筛选/勾选；卡片翻面/自评；空/加载/错误态；
- [x] 测试 AC-01、AC-05、AC-09（待办/卡片部分）；注入缺字段/超长/非法枚举的 LLM 响应，验证回滚。

> 实施偏差：LLM 不自动重试，失败后按 `failed_stage=structuring` 手动重试；`sourceKnowledgePointId` 本次统一为 null（知识点 ID 尚未生成）；AC-01 用 10 分钟 WAV 代替 mp3；知识点编辑与 AC-09 的编辑部分留到 P5。

> **追加交付（2026-12-13）**：音频预处理（FFmpeg 转码 + 降噪 + 按静音切分）作为 P3.5 落在 `providers/audio/`，默认 `AUDIO_PROVIDER=none` 不影响既有链路。计划见 `docs/plans/ffmpeg-audio-preprocess.md`，实施记录见 `docs/implementation/p3-5-audio-preprocess.md`。

**文件与分支**

| 分支 | 文件/目录 | 提交内容 | 合并到 |
| --- | --- | --- | --- |
| `feature/llm-extraction` | `apps/server/src/providers/llm/{types.ts,mock.provider.ts,real.provider.ts,index.ts}`、`apps/server/src/services/extraction.service.ts`、`apps/server/src/services/prompts/extract-v1.ts`、`apps/server/src/lib/schema/extraction.ts`、`apps/server/src/repositories/{knowledge-point,todo,flashcard}.repository.ts`、`apps/server/src/routes/{knowledge-points,todos,flashcards}.routes.ts`、`apps/server/src/routes/recordings.routes.ts`（追加嵌套 GET）、`packages/shared/src/types/learning.ts`、`apps/server/src/services/__tests__/extraction.*.test.ts` | LLM 契约、切窗、校验、事务入库、内容 API | `dev` |
| `feature/learning-content-ui` | `apps/web/src/api/{knowledge-points,todos,flashcards}.ts`、`apps/web/src/features/knowledge/KnowledgeList.tsx`、`apps/web/src/features/todo/{TodoList.tsx,TodoFilter.tsx}`、`apps/web/src/features/review/{FlashcardList.tsx,FlashcardReview.tsx}`、`apps/web/src/pages/RecordingDetailPage.tsx`（Tab 集成）、`apps/web/src/hooks/useLearningContent.ts`、`apps/web/src/lib/error-messages.ts`（追加） | 三类内容展示、勾选、自评 | `dev` |

**退出标准**

- [x] Mock LLM 下，转写完成自动进入 `ready`，三类数据可见；
- [x] 非法 JSON/缺字段时状态 `failed`，D4/D5/D6 无半成品，转写仍可阅读；
- [x] 事务测试：模拟第三条写入失败，前两条也不存在；
- [x] 待办勾选刷新保持；卡片自评后 `review_count` 递增；
- [x] AC-01、AC-05、AC-09（待办/卡片部分）通过；
- [x] M2 演示链路可走通“上传 → 转写 → 结构化 → 内容展示”（本机已用真实 HTTP + CDP 走通；`v0.1.0-m2` tag 待分支合并后补）。

**合并动作**

- 合并顺序：`llm-extraction` → `learning-content-ui`；
- 均 Squash merge；`llm-extraction` 合并前必须通过事务回滚测试；
- 真实 LLM 适配器可先合并但开关关闭；发布前必须打开做一次冒烟；
- 合并后在 `dev` 打 `v0.1.0-m2` 内部演示 tag。
- 实际：两个分支为堆叠关系，均已推送远端；PR 与 `v0.1.0-m2` 待仓库负责人执行，尚未合入 `dev`。

---

### 4.6 P5：编辑、异常与硬化（D12～D14，12/22～12/24）

**目标**：补齐最小编辑能力，处理失败/恢复/安全/兼容性，进入代码冻结。

**任务**

- [ ] 知识点编辑：标题/内容校验，空值/超长拒绝，保存后刷新保持（必做）；
- [ ] 失败重试 UI：按 `failed_stage` 选择转写/结构化重试；错误码中文提示；
- [ ] 进程重启恢复：中断任务标记 `failed`（`error_code=INTERRUPTED`），可重试；
- [ ] 日志：requestId、recordingId、stage、durationMs、errorCode；不记录音频/全文/卡片内容；
- [ ] 安全：路径穿越、XSS、密钥扫描、错误响应脱敏；
- [ ] 兼容性：Chrome/Edge 最近两个大版本，1280×720 无横向滚动；键盘可完成上传/播放/勾选/翻面；
- [ ] 缺陷修复：AC-02～AC-09、AC-12 回归；
- [ ] stretch（仅在 D13 前主链路全绿时做）：转写搜索、待办增删改、卡片增删改、上传取消、409 并发冲突。

**文件与分支**

| 分支 | 文件/目录 | 提交内容 | 合并到 |
| --- | --- | --- | --- |
| `feature/content-editing` | `apps/server/src/routes/knowledge-points.routes.ts`（PATCH）、`apps/server/src/services/knowledge-point.service.ts`、`apps/web/src/features/knowledge/KnowledgeEditModal.tsx`、`apps/web/src/api/knowledge-points.ts`、测试文件 | 知识点编辑最小闭环 | `dev` |
| `feature/error-retry-hardening` | `apps/web/src/components/{FailedBanner.tsx,RetryButton.tsx}`、`apps/web/src/lib/error-messages.ts`（追加）、`apps/server/src/services/recovery.service.ts`、`apps/server/src/lib/logger.ts`（追加）、`apps/server/src/routes/health.routes.ts`（追加）、安全修复与测试 | 重试、恢复、日志、健康检查、安全硬化 | `dev` |

**退出标准**

- AC-01～AC-09、AC-12 通过；
- 无 P0 缺陷；P1 缺陷有明确“修复/延后”结论；
- 代码冻结（D14 18:00）后只接受 `fix/*` 的发布阻塞修复；
- 本机实际跑通完整演示脚本，记录命令与结果。

**合并动作**

- 两个分支 Squash merge 到 `dev`；
- 合并顺序：`content-editing` → `error-retry-hardening`；
- 冻结后新问题一律 `fix/*` 从 `dev` 切出，PR 回 `dev`，不直接改发布分支。

---

### 4.7 P6：验收与发布（D14～D15，12/24～12/25）

**目标**：把 `dev` 变成可复现的 `v0.1.0`，完成发布合并、tag 与回同步。

**任务**

- [ ] 验收套件：API 集成测试 + 手工验收清单；至少覆盖 AC-01～AC-09、AC-12；
- [ ] 演示数据：`seed` 生成一条可演示录音/转写/三类内容（不提交音频文件）；
- [ ] 发布分支：版本号、CHANGELOG、README 启动步骤、`.env.example` 最终检查；
- [ ] 全量门禁：`pnpm install --frozen-lockfile`、`typecheck`、`lint`、`build`、测试；
- [ ] 干净克隆测试：新目录 clone `dev`，按 README 启动成功；
- [ ] 备份/恢复演练：`data/` SQLite 与 `storage/` 音频可复制恢复；
- [ ] 发布 PR `dev → main`，Merge commit；打 `v0.1.0` tag；
- [ ] 发布后 `main → dev` 同步 PR，避免分叉。

**文件与分支**

| 分支 | 文件/目录 | 提交内容 | 合并到 |
| --- | --- | --- | --- |
| `chore/acceptance-suite` | `tests/acceptance/**`、`docs/acceptance.md`、`apps/server/src/db/seed.ts`（演示数据补充） | 验收脚本/清单、演示数据 | `dev` |
| `chore/release-v0.1.0` | `CHANGELOG.md`、`README.md`、根 `package.json` 版本、`docs/release-notes-v0.1.0.md` | 版本与发布说明，不改业务代码 | `dev` |

**退出标准**

- `dev` 全量门禁通过，干净克隆可启动；
- `main` 的发布合并提交通过同一套 CI；
- `v0.1.0` tag 指向 `main` 发布提交；
- 发布说明列出：已实现、未实现、Mock/真实 provider 状态、已知问题、回滚方式；
- `main → dev` 同步完成。

**合并动作**

1. `chore/acceptance-suite`、`chore/release-v0.1.0` 分别 PR → `dev`，Squash merge；
2. 在 `dev` 上跑全量门禁；
3. 开 `dev → main` 发布 PR，标题 `chore(release): v0.1.0`，使用 **Create a merge commit**；
4. 在 `main` 的合并提交上打 tag 并推送；
5. 开 `main → dev` 同步 PR，使用 **Merge commit**；
6. 删除已合并的功能分支。

---

## 5. 每个阶段分支的合并方案汇总

| 阶段 | 分支 | 主要文件 | 目标 | 合并方式 | 合并前门禁 | 时点 |
| --- | --- | --- | --- | --- | --- | --- |
| P0 | `chore/development-plan` | `docs/developments.md` | `dev` | Squash | 文档评审 | D1 |
| P0 | `chore/docs-baseline` | `docs/requirements/**`、`docs/prototype/**` | `dev` | Squash | 不含 `AGENTS.md` | D1 |
| P0 | `chore/adr-0001` | `docs/adr/0001-mvp-decisions.md` | `dev` | Squash | 决策人确认 | D1 |
| P0 | `chore/repo-bootstrap` | 根配置、CI、脚手架、env 模板 | `dev` | Squash | typecheck/lint/build | D1 |
| P1 | `feature/shared-contracts` | `packages/shared/src/**` | `dev` | Squash | DTO 评审 | D2 |
| P1 | `feature/db-schema` | `db/**`、`repositories/**` | `dev` | Squash | 空库迁移成功；Q1 已定 | D2 |
| P1 | `chore/app-foundation` | server/web 启动骨架 | `dev` | Squash | health 200；前端可开 | D3 |
| P2 | `feature/recording-api` | 上传/列表/详情/删除/音频流 | `dev` | Squash | AC-02/03/07；Range 206 | D4 |
| P2 | `feature/recording-ui` | 上传/列表/详情/播放器 | `dev` | Squash | 真实接口联调通过 | D5 |
| P3 | `feature/asr-provider` | `providers/asr/**` | `dev` | Squash | Mock + 真实适配器单测 | D7 |
| P3 | `feature/transcription-pipeline` | 状态机、队列、重试、transcript 入库 | `dev` | Squash | AC-04/06；并发重试 | D8 |
| P3 | `feature/transcript-ui` | 转写 Tab、分段定位、轮询 | `dev` | Squash | AC-08；页面实测 | D8 |
| P4 | `feature/llm-extraction` | `providers/llm/**`、抽取服务、内容 API | `dev` | Squash | AC-05；事务回滚 | D10 |
| P4 | `feature/learning-content-ui` | 三类内容 Tab、勾选、自评 | `dev` | Squash | AC-01/09；页面实测 | D12 |
| P5 | `feature/content-editing` | 知识点 PATCH + 编辑弹窗 | `dev` | Squash | AC-09；校验 | D13 |
| P5 | `feature/error-retry-hardening` | 重试、恢复、日志、安全 | `dev` | Squash | AC-12；无 P0 缺陷 | D14 |
| P6 | `chore/acceptance-suite` | 验收测试/清单、seed | `dev` | Squash | AC-01～09/12 | D14 |
| P6 | `chore/release-v0.1.0` | CHANGELOG、README、版本 | `dev` | Squash | 全量门禁 | D15 |
| 发布 | `dev` | 全部 | `main` | **Merge commit** | 干净克隆；全量门禁 | D15 |

### 5.1 功能分支标准操作

```powershell
# 1. 从最新 dev 切出
git switch dev
git pull --rebase
git switch -c feature/recording-api

# 2. 开发、提交
git add <files>
git commit -m "feat(recording): 支持音频上传与建档"

# 3. 推送并开 PR（base=dev）
git push -u origin feature/recording-api

# 4. PR 通过 CI 和评审后，在 GitHub 选择 Squash and merge
# 5. 本地清理
git switch dev
git pull --rebase
git branch -d feature/recording-api
```

同步 `dev` 到功能分支：

```powershell
git fetch origin
git switch feature/recording-api
git rebase origin/dev
# 解决冲突后
git rebase --continue
git push --force-with-lease
```

> 只允许对**自己的功能分支**使用 `--force-with-lease`；`main`/`dev` 永不 force push。

### 5.2 发布合并标准操作

```powershell
# 发布前确认 dev 干净、CI 绿
git switch dev
git pull --rebase

# 1. 在 GitHub 开 dev -> main 的 PR，标题：chore(release): v0.1.0
# 2. 选择 Create a merge commit（不要 Squash/Rebase）
# 3. 合并后本地同步 main 并打 tag
git switch main
git pull --rebase
git tag -a v0.1.0 -m "LearnFlow v0.1.0"
git push origin v0.1.0

# 4. 开 main -> dev 的同步 PR，使用 Merge commit
# 以下为管理员可选操作，仅当分支保护允许直推 dev 时执行：
git switch dev
git pull --rebase
git merge --no-ff origin/main -m "chore: sync main after v0.1.0"
git push origin dev
```

### 5.3 发布后热修

```powershell
git switch main
git pull --rebase
git switch -c fix/asr-timeout

# 修复、验证、提交
git add <files>
git commit -m "fix(asr): 修正超时重试计数"

# PR -> main，Merge commit；打补丁 tag，例如 v0.1.1
# 然后 PR main -> dev，或本地合并 main 到 dev，避免下次发布分叉
```

---

## 6. 质量门禁与验收

### 6.1 每个 PR 的必过项

```powershell
pnpm install --frozen-lockfile
pnpm typecheck
pnpm lint
pnpm build
pnpm test
```

- 后端改动：至少一组接口/服务测试；错误路径有断言；
- 前端改动：本机实际打开页面走通主路径，附截图或文字记录；
- 数据库改动：空库 migration + 回滚/重建验证；
- 安全相关：检查错误响应、日志、前端 bundle 不含密钥。

### 6.2 验收对照

| 编号 | 场景 | 本版要求 | 阶段 |
| --- | --- | --- | --- |
| AC-01 | 上传 10 分钟 mp3，等待处理完成 | 必须 | P4 |
| AC-02 | `.exe` 改名 `.mp3` 上传 | 必须 | P2 |
| AC-03 | 上传超过 200 MB | 必须 | P2 |
| AC-04 | 模拟 ASR 超时/502 | 必须 | P3 |
| AC-05 | 模拟 LLM 非法 JSON/缺字段 | 必须 | P4 |
| AC-06 | 并发点击两次重试 | 必须 | P3 |
| AC-07 | 删除录音 | 必须 | P2 |
| AC-08 | 分段定位播放 + Range | 必须 | P3 |
| AC-09 | 编辑知识点、勾选待办、卡片自评 | 必须（最小集） | P4/P5 |
| AC-10 | 转写关键词搜索 | Stretch | P5 |
| AC-11 | 10,000 条录音压测 | 延后 | v0.2 |
| AC-12 | 安全扫描与手工用例 | 必须 | P5 |

### 6.3 发布门禁

- [ ] `main` 发布提交与 `dev` 通过同一套 CI；
- [ ] 干净目录 clone 后按 README 可启动；
- [ ] 空库迁移 + seed 可重复；
- [ ] AC-01～AC-09、AC-12 全过；
- [ ] 真实 ASR、LLM 各一次冒烟；
- [ ] 前端 bundle、日志、错误响应无密钥；
- [ ] 删除录音后磁盘与 DB 均清理；
- [ ] 发布说明写明已知问题与回滚方式；
- [ ] `main → dev` 已同步。

---

## 7. 风险、检查点与裁剪顺序

### 7.1 主要风险

| 风险 | 触发信号 | 应对 | 责任 |
| --- | --- | --- | --- |
| Q1 ORM 未定 | D1 结束仍无结论 | 暂停 `feature/db-schema`，先做 shared contracts 和 UI 壳；D2 必须定 | 技术负责人 |
| ASR/LLM 密钥未到 | D9 仍无可用凭证 | 开发用 Mock；发布前真实冒烟；否则只发内部演示版 | 项目负责人 |
| 长音频超时/上下文超限 | 30 分钟以上转写失败 | 分段切窗 + 重叠；超时/重试；限制演示音频 ≤60 分钟 | 后端 |
| LLM 输出不稳定 | JSON 缺字段/多余文本 | 严格 Schema 校验；失败重试；提示词版本化；不落半成品 | 后端 |
| 进度落后 | D8 或 D12 检查点未达 | 按 7.3 顺序裁剪，不砍主链路 | 全员 |
| SQLite 并发写 | 后台任务与编辑冲突 | 单实例、任务串行、短事务；预留 MySQL | 后端 |
| Windows 路径/长路径 | 安装或文件操作失败 | 坚持 pnpm；路径用 `path.join`；不手工拼 `\` | 全员 |
| 单人开发 | 前端/后端串行 | 砍掉全部 stretch；只保 P0；必要时延到第 4 周 | 项目负责人 |
| 无鉴权 | 有人提议公网部署 | 本版只本机/受信网络；公网前必须补鉴权 | 项目负责人 |

### 7.2 检查点

| 检查点 | 时间 | 不通过怎么办 |
| --- | --- | --- |
| CP1 | D3 结束 | P1 未完成：P2 顺延 1 天，砍掉上传进度/取消 |
| CP2 | D8 结束 | P3 未完成：暂停 P4 UI，先保转写链路；砍搜索/卡片 CRUD |
| CP3 | D12 结束 | P4 未完成：冻结新功能，只修主链路；知识点编辑顺延 v0.2（需项目负责人确认） |
| 代码冻结 | D14 18:00 | 只接受发布阻塞 `fix/*`；其他进 v0.2 |
| 发布 | D15 | 未达门禁则发 `v0.1.0-rc.1`，不强行 tag 正式版 |

### 7.3 裁剪顺序（从先砍到后砍）

1. 转写关键词搜索（AC-10）；
2. 卡片新增/编辑/删除（FR-CARD-03）；
3. 待办新增/编辑/删除（FR-TODO-03/04）；
4. 上传进度/取消（FR-UPL-03）；
5. 知识点删除（FR-KP-03）；
6. 并发编辑 409 冲突（FR-SYS-04）；
7. 10,000 条性能压测（AC-11）。

**不能砍**：

- 上传 → 转写 → 结构化 → `ready` 主链路；
- 状态机、失败重试、幂等、事务回滚；
- 删除录音的级联清理；
- 音频 Range 播放与分段定位；
- 统一错误体、密钥不泄漏、路径穿越防护；
- CI 与 `typecheck`/`lint`/`build`。

---

## 8. 首日执行清单（PowerShell）

```powershell
Set-Location D:\vscode\deepseek-harness\LearnFlow

# 1. 建 dev
git switch main
git pull --rebase
git switch -c dev
git push -u origin dev

# 2. 提交本计划（只加本文件，不要 git add docs/ 全量）
git switch dev
git switch -c chore/development-plan
git add docs/developments.md
git commit -m "docs(plan): 增加三周 MVP 开发计划"
git push -u origin chore/development-plan

# 3. 在 GitHub 开 PR：chore/development-plan -> dev，Squash merge
# 4. 建仓库底座（脚手架写入 package.json 后再执行安装与门禁）
git switch dev
git pull --rebase
git switch -c chore/repo-bootstrap
pnpm install
pnpm typecheck
pnpm lint
pnpm build
```

首日必须确认：

- [ ] `dev` 已创建并受保护；
- [ ] Q1（ORM）、Q2（ASR）、Q3（LLM）、Q4（鉴权/部署）、状态管理库有结论或明确截止时间；
- [ ] CI 能在 PR 上跑通；
- [ ] 所有人知道：功能分支从 `dev` 切、PR 回 `dev`、不直接碰 `main`；
- [ ] 所有人知道：`AGENTS.md`、`.env`、`storage/`、`data/` 不入库。

---

## 9. 附录

### 9.1 分支命名速查

| 前缀 | 用途 | 示例 |
| --- | --- | --- |
| `feature/` | 新功能/垂直切片 | `feature/recording-api`、`feature/transcript-ui` |
| `fix/` | 缺陷修复 | `fix/asr-timeout`、`fix/upload-magic-bytes` |
| `chore/` | 脚手架、CI、文档、发布 | `chore/repo-bootstrap`、`chore/release-v0.1.0` |

### 9.2 PR 模板

```markdown
## 改了什么

## 为什么

## 怎么验证
- [ ] pnpm typecheck
- [ ] pnpm lint
- [ ] pnpm build
- [ ] pnpm test
- [ ] 页面/接口实际验证：

## 风险与回滚

## 截图/日志（可选）
```

### 9.3 发布检查清单

- [ ] `dev` 全量 CI 绿；
- [ ] 干净克隆可启动；
- [ ] AC-01～AC-09、AC-12 通过；
- [ ] 真实 ASR/LLM 冒烟；
- [ ] 无密钥/音频/数据库文件入库；
- [ ] `CHANGELOG.md`、`README.md`、`.env.example` 更新；
- [ ] `dev → main` Merge commit；
- [ ] `v0.1.0` tag；
- [ ] `main → dev` 同步；
- [ ] 发布说明与回滚步骤已发出。