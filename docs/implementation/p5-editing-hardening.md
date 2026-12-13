# P5 实施记录：编辑、异常与硬化

- 文档编号：LF-IMPL-P5-001
- 实施日期：2026-12-13
- 对应计划：`docs/developments.md` 4.6 P5（原排期 D12～D14，12/22～12/24）
- 状态：进行中。第一批（小任务 1～2）已完成并验证；其余任务待后续批次

## 1. 任务拆分与小任务映射

P5 在计划书中有 8 项任务。为便于逐段交付与复核，拆成 6 个可独立验证的小任务，每批执行 2 个：

| 小任务 | 对应计划任务 | 分支 | 状态 |
| --- | --- | --- | --- |
| 1 | 知识点编辑（服务端 PATCH + 校验 + 测试） | `feature/content-editing` | 已完成 |
| 2 | 知识点编辑（前端编辑弹窗 + 列表入口 + 页面实测） | `feature/content-editing` | 已完成 |
| 3 | 失败重试 UI + 错误码中文提示 | `feature/error-retry-hardening` | 待执行 |
| 4 | 进程重启恢复 + 日志字段补齐 + 健康检查 | `feature/error-retry-hardening` | 待执行 |
| 5 | 安全硬化（路径穿越、XSS、密钥扫描、错误响应脱敏） | `feature/error-retry-hardening` | 待执行 |
| 6 | 兼容性与键盘可达性核查 + AC-02～AC-09/AC-12 回归 | `feature/error-retry-hardening` | 待执行 |
| stretch | 转写搜索、待办/卡片增删改、上传取消、409 并发 | 视主链路情况 | 待定 |

## 2. 本批结论（小任务 1～2）

计划书中 `feature/content-editing` 的退出标准「AC-09；校验」中属于知识点编辑的部分已完成：

- 新增 `PATCH /api/v1/knowledge-points/:id`，只允许修改 `title` 与 `content`；
- 校验规则与服务端共享常量 `TEXT_LIMITS` 对齐：标题非空、≤200 字，内容非空、≤5000 字；空值、纯空白、显式 `null`、未知字段、空请求体统一 400；知识点不存在 404；
- 标题保存时裁剪首尾空白，内容保持原样（保留缩进与换行）；
- 编辑成功后列表局部替换 + 失效缓存，刷新页面仍保持新值；
- 前端新增编辑弹窗，只提交改动过的字段，未改动直接关闭且不发请求；校验与服务端一致，中文错误提示；
- `pnpm typecheck`、`pnpm lint`、`pnpm test` 全绿；本机 HTTP + Edge 无头 CDP 实测通过。

## 3. 交付内容

### 3.1 服务端

| 文件 | 改动 |
| --- | --- |
| `apps/server/src/routes/knowledge-points.routes.ts` | 新增。`PATCH /:id`，只做参数解析与响应 |
| `apps/server/src/routes/index.ts` | 注册 `/knowledge-points` 路由 |
| `apps/server/src/services/learning-content.service.ts` | 新增 `parseUpdateKnowledgePointRequest`、`updateKnowledgePoint` |
| `apps/server/src/repositories/knowledge-point.repository.ts` | 新增 `findById`（`findUnique`） |
| `apps/server/src/__tests__/learning-content.api.test.ts` | 新增 4 个用例：保存与列表一致、单字段更新、非法输入矩阵、边界长度与 404 |

校验实现要点：

| 输入 | 结果 |
| --- | --- |
| `{}` | 400 `VALIDATION_ERROR`「请至少提交标题或内容」 |
| `{ title: '' / '   ' / null }` | 400「标题不能为空」/「标题必须是字符串」，`details[0].field=title` |
| `{ title: 'x'.repeat(201) }` | 400「标题不能超过 200 个字符」 |
| `{ content: 'x'.repeat(5001) }` | 400「内容不能超过 5000 个字符」 |
| `{ sortOrder: 3 }` | 400「不支持的字段：sortOrder」 |
| `{ title: '  新标题  ' }` | 200，落库为 `新标题`，`content` 保持原值 |
| 不存在的 id | 404 `NOT_FOUND` |

### 3.2 前端

| 文件 | 改动 |
| --- | --- |
| `apps/web/src/api/knowledge-points.ts` | 新增 `updateKnowledgePoint(id, payload)` |
| `apps/web/src/hooks/useLearningContent.ts` | 新增 `useUpdateKnowledgePoint`：成功后替换单条 DTO，`onSettled` 失效列表 |
| `apps/web/src/features/knowledge/KnowledgeEditModal.tsx` | 新增。表单弹窗、脏字段提交、校验、成功/失败提示 |
| `apps/web/src/features/knowledge/KnowledgeList.tsx` | 每条知识点右侧「编辑」按钮（带 `aria-label`），持有弹窗状态 |

## 4. 与计划书的差异

| 项 | 计划书 | 实际 | 原因 |
| --- | --- | --- | --- |
| 编辑范围 | 「知识点编辑：标题/内容校验」 | 仅 `title` / `content`，不支持调整排序 | 排序调整不在 P5 最小集内，避免扩大接口面 |
| 空值处理 | 「空值/超长拒绝」 | 拒绝空字符串/纯空白/`null`，不做删除 | 保持 PATCH 只改内容，删除留给后续需求 |
| 编辑入口 | 未指定 | 每条知识点行内「编辑」文本按钮 | 项目未安装 `@ant-design/icons`，按「最小依赖」原则未新增，用文字按钮 |
| 分支 | `feature/content-editing` | 已从当前工作分支 `feature/learning-content-ui` 切出（堆叠分支） | P4 两个分支尚未合入 `dev`，需按顺序合并 |

## 5. 验证结果

### 5.1 自动门禁

| 命令 | 结果 |
| --- | --- |
| `pnpm typecheck` | 通过（shared / server / web） |
| `pnpm lint` | 通过 |
| `pnpm test` | 通过；server 175 个（新增 4 个知识点编辑用例）、shared 6 个 |

### 5.2 本机 HTTP 实测（Mock ASR/LLM）

```text
upload  = 201（status=uploaded）
status  = ready
count   = 3 knowledge points
PATCH   { title: "  编辑后的标题  ", content: "编辑后的内容\n第二行" } → 200
patched title  = [编辑后的标题]         # 首尾空白已裁剪
reloaded title = [编辑后的标题]         # 重新请求列表保持新值
PATCH   { title: "   " } → 400 {"code":"VALIDATION_ERROR","message":"标题不能为空"}
```

### 5.3 页面实测（Edge 无头 + CDP，1280×720 视口）

| 检查 | 结果 |
| --- | --- |
| 点击「编辑」打开弹窗 | `modal-open` |
| 标题清空后保存 | 字段下方提示「请输入标题」，请求未发出 |
| 填写合法值保存 | 弹窗关闭，列表即时显示「CDP 编辑标题」与内容 |
| 刷新页面并切到知识点 Tab | 新值仍在（`afterReloadKeepsEdit=True`） |
| 编辑按钮可聚焦、有可访问名 | `ariaLabel=编辑知识点：…`，`focusable=true`，高度 24px |
| 浏览器控制台错误 | 0 个 |

截图：![P5 知识点编辑](screens/p5-knowledge-edit.png)

## 6. 提交记录

| 顺序 | 分支 | 内容 | 状态 |
| --- | --- | --- | --- |
| 1 | `feature/content-editing` | 知识点 PATCH、编辑弹窗、测试、本文档与截图 | 待提交 |

> 一次性冒烟脚本（HTTP PATCH 与 CDP 驱动）用后已删除，未沉淀到 `scripts/`。

## 7. 已知限制与风险

1. **排序不可编辑**：知识点顺序仍由抽取时的 `sortOrder` 决定；手动调整需扩展接口。
2. **无并发冲突检测**：两个标签页同时编辑同一条知识点时后写覆盖先写。计划书把 409 并发列为 stretch，本批未实现。
3. **编辑不触发重新整理**：手动编辑后再次「重试整理」会以 LLM 结果整体覆盖，当前没有保护提示。
4. **前端无自动化测试**：编辑弹窗以 CDP 实测为准，未引入组件测试框架。
5. **堆叠分支**：`feature/content-editing` 基于尚未合并的 `feature/learning-content-ui`，合并顺序不能颠倒。

## 8. 下一批（小任务 3～4）

- 失败重试 UI：按 `failed_stage` 展示转写/结构化重试入口，错误码映射中文提示；
- 进程重启恢复：验证 `INTERRUPTED` 标记与可重试，补齐 `requestId / recordingId / stage / durationMs / errorCode` 日志字段与健康检查。