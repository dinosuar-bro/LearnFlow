# LearnFlow v0.1.0 发布说明

- 发布分支：`main`（由 `dev` 经 **Merge commit** 合入）
- 发布提交：`dev → main` 的发布合并提交
- Tag：`v0.1.0`（打在 `main` 的发布提交上）
- 发布依据：[`docs/acceptance.md`](acceptance.md) 全部门禁项、[`CHANGELOG.md`](../CHANGELOG.md)

## 1. 本版做了什么

把「课堂录音 → 转写 → 结构化学习内容 → 阅读与编辑」这条主链路做成可本机演示、可复现部署的 MVP。

| 能力 | 状态 | 说明 |
| --- | --- | --- |
| 音频上传 | 已实现 | mp3 / m4a / wav / webm，≤200 MB，扩展名 + MIME + magic bytes 三重校验 |
| 音频播放 | 已实现 | HTTP Range（200/206/416），转写分段点击定位播放 |
| ASR 转写 | 已实现 | 异步队列、状态机、自动重试 3 次、按阶段手动重试 |
| 音频预处理 | 已实现（可选） | `AUDIO_PROVIDER=local-ffmpeg`：转码、降噪、按静音切分并合并 |
| LLM 结构化 | 已实现 | 切窗 6000 字 / 60 段，Schema 校验，事务提交，失败不落半成品 |
| 知识点 | 已实现 | 列表、编辑（乐观锁）、上移/下移、手动编辑标记与覆盖保护 |
| 待办 | 部分实现 | 勾选与状态筛选；新增/编辑/删除未做 |
| 复习卡片 | 部分实现 | 翻面、三档自评、复习次数；新增/编辑/删除未做 |
| 失败恢复 | 已实现 | 失败横幅按阶段重试、重启中断标记 `INTERRUPTED` |
| 安全 | 已实现 | 统一错误体、安全响应头、路径穿越防护、日志脱敏、依赖审计 |

完整变更见 [`CHANGELOG.md`](../CHANGELOG.md)。

## 2. 未实现 / 延后

| 项 | 原因 | 计划 |
| --- | --- | --- |
| AC-10 转写关键词搜索 | stretch，未排进 MVP | v0.2 |
| 待办/卡片增删改（FR-CARD-03、FR-TODO-03/04） | 按裁剪顺序延后 | v0.2 |
| 上传进度/取消（FR-UPL-03） | 按裁剪顺序延后 | v0.2 |
| AC-11 10,000 条录音压测 | 按裁剪顺序延后 | v0.2 |
| 服务端回填 `durationMs` | 详情页仍用浏览器音频元数据 | v0.2（演示录音已写入真实时长） |
| 鉴权 | MVP 单用户、只绑 `127.0.0.1` | 公网前必须补 |

## 3. Provider 状态（Mock / 真实）

| 能力 | 默认 | 真实模式 | 备注 |
| --- | --- | --- | --- |
| ASR | `ASR_PROVIDER=mock` | `openai-compatible` | 需 `ASR_BASE_URL` / `ASR_API_KEY` / `ASR_MODEL` |
| LLM | `LLM_PROVIDER=mock` | `openai-compatible` | 默认指向 SiliconFlow，需 `LLM_API_KEY` |
| 音频预处理 | `AUDIO_PROVIDER=none` | `local-ffmpeg` | 使用 `@ffmpeg-installer/ffmpeg` 自带二进制 |

**真实 API 验证状态**：ASR 与 LLM 两条真实链路已由仓库负责人在本机真实 API 环境完成端到端验证（上传 → 转写 → 结构化 → 三类内容），本轮发布不再重复冒烟。

**本项目不提供、也不代购任何模型服务**：所有模型调用都走使用者自己的第三方账号（OpenAI 兼容协议），费用与数据合规由使用者自行承担。仓库内不含任何密钥；未配置时使用 Mock 固定夹具，链路可跑通但不产生真实内容。配置方法见 [`README.md`](../README.md) 的「模型服务与 API 配置」。

对只有全文、没有分段信息的语音模型，服务会自动把全文包装成一条全时段分段，转写、结构化与展示照常进行，不会因此失败。

## 4. 已知问题

1. **前端无自动化交互测试**：界面交互依赖人工验收；可自动化的 12 项已用 Chrome 无头浏览器 + CDP 跑通并截图（见 [`docs/acceptance.md`](acceptance.md) 第 6 节），其余需人工操作。
2. **前端 bundle 偏大**：AntD 全量引入，未做按页动态 import 拆包。
3. **重启恢复仅单实例**：按启动时一次性扫描判定中断，多实例需改心跳/超时；恢复后不自动重跑。
4. **覆盖保护是录音级**：该录音只要有任意手动编辑，结构化重试就需 `force: true` 确认。
5. **排序不是拖拽**：只有上移/下移按钮。
6. **乐观锁依赖客户端时间戳**：单用户 MVP 可接受，客户端篡改可绕过冲突检测。
7. **依赖审计需换源**：默认 npmmirror 源无 audit 接口，需 `--registry=https://registry.npmjs.org/`；overrides 为临时兜底。
8. **`pnpm format:check` 全仓不通过**：历史文件未格式化，不阻断发布。

## 5. 升级与回滚

### 5.1 从旧版本升级

```powershell
Set-Location D:\vscode\deepseek-harness\LearnFlow
git switch main
git pull --rebase
pnpm install --frozen-lockfile
pnpm db:migrate      # 只追加迁移，不删数据
pnpm db:seed         # 幂等；会补齐演示音频
pnpm dev
```

### 5.2 回滚方式

| 场景 | 操作 |
| --- | --- |
| 功能回退 | `git checkout v0.1.0-m2 -- .` 后重新 `pnpm install` / `pnpm build`，或直接检出 `v0.1.0-m2` 的提交 |
| 数据回退 | 停服 → 用第 5.3 节的备份覆盖 `data/learnflow.db` 与 `storage/` → 重启 |
| 紧急热修 | 从 `main` 切 `fix/*` → PR 回 `main`（Merge commit）→ 打补丁 tag `v0.1.1` → 再同步 `dev` |

数据库迁移只向前追加，当前版本没有破坏性变更，回旧版本无需降级迁移；但**旧版本不会读取 v0.1.0 新增的 `manually_edited_at` 列**，回退前建议先备份。

### 5.3 备份

```powershell
$stamp = Get-Date -Format yyyyMMdd-HHmmss
New-Item -ItemType Directory -Force "backup/$stamp" | Out-Null
Copy-Item data/learnflow.db "backup/$stamp/learnflow.db"
Copy-Item storage "backup/$stamp/storage" -Recurse
```

恢复步骤见 [`docs/acceptance.md`](acceptance.md) 第 4 节。

## 6. 发布检查（勾选后即发布）

- [x] `dev` CI 全绿，全量门禁（`install --frozen-lockfile` / `typecheck` / `lint` / `build` / `test`）通过；
- [x] 干净克隆 `dev` 按 README 可启动；
- [x] 空库迁移 + seed 可重复；
- [x] AC-01～AC-09、AC-12 全过（`acceptance.suite.test.ts` + 无头浏览器验收 12 项）；
- [x] 真实 ASR、LLM 各一次冒烟（仓库负责人在本地真实 API 环境完成）；
- [x] 前端 bundle、日志、错误响应无密钥；
- [x] 删除录音后磁盘与 DB 均清理；
- [x] 发布说明已更新（本文件）；
- [ ] `dev → main` 发布合并（Merge commit）后勾选；
- [ ] `v0.1.0` tag 已在 `main` 发布提交上打出；
- [ ] `main → dev` 已同步。
