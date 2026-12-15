# 仓库治理与分支保护

> 关联：`docs/developments.md` 第 2 章、`docs/adr/0001-mvp-decisions.md`
> 状态：分支模型与规则已约定；`dev` 与 `main` 已在 GitHub 开启保护（2026-12-06 验证：直接 push `dev` 被 GH013 拒绝，必须走 PR + CI）。

## 1. 分支职责

| 分支 | 用途 | 来源 | 合并到 | 合并方式 |
| --- | --- | --- | --- | --- |
| `main` | 可发布版本，只接收发布 PR | 初始提交 | — | — |
| `dev` | 集成分支，所有功能先到此 | `main` | `main`（仅发布） | Merge commit |
| `feature/*` | 单个功能/垂直切片 | `dev` | `dev` | Squash merge |
| `fix/*` | 开发期缺陷修复 | `dev` | `dev` | Squash merge |
| `chore/*` | 脚手架、CI、文档、发布 | `dev` | `dev` | Squash merge |
| `fix/*`（发布后热修） | 线上缺陷 | `main` | `main`，再回 `dev` | Merge commit |

硬规则：

- 禁止直接向 `main`、`dev` 提交；所有改动走 PR。
- 禁止 `push --force` 到 `main`、`dev`；功能分支同步用 `rebase`。
- 一个分支只做一件事；业务 PR 尽量 ≤400 行，超过就拆。
- 合并后删除 head branch。

## 2. 必须开启的分支保护

对 `dev` 与 `main` 分别添加分支保护规则：

| 设置 | `dev` | `main` |
| --- | --- | --- |
| Require a pull request before merging | 是 | 是 |
| Required approvals | 0（单人开发）/ 1（多人） | 0（单人开发）/ 1（多人） |
| Require status checks to pass | `typecheck / lint / build / test` | 同左 |
| Require branches to be up to date before merging | 是 | 是 |
| Require conversation resolution before merging | 是 | 是 |
| Do not allow bypassing the above settings | 是 | 是 |
| Allow force pushes | 否 | 否 |
| Allow deletions | 否 | 否 |
| Require linear history | 不开启 | 不开启 |

说明：

- 本仓库单人开发，`dev`/`main` 的 approval 数可设为 0，但必须保留 CI 与自查清单；进入多人协作后再改为 1。
- `main` 的 PR 只允许 `dev → main` 的发布 PR；日常功能/修复 PR 一律指向 `dev`。
- 不使用 `Require linear history`：`dev → main` 发布使用 Merge commit，开启后会阻止发布合并。
- 仓库设置中开启 **Automatically delete head branches**，对应「合并后删除分支」。
- `AGENTS.md`、`.env`、`storage/`、`data/` 不入库；`.gitignore` 已覆盖。

## 3. 开启步骤

1. 用仓库管理员账号打开 `Settings → Branches`；
2. 为 `dev` 添加 branch protection rule，按上表勾选；
3. 为 `main` 重复一次；
4. 打开 `Settings → General → Pull Requests`，勾选 **Automatically delete head branches**；
5. 确认 `Actions` 中 `CI` 工作流能在 PR 上运行；
6. 用 `GET /repos/{owner}/{repo}/branches/dev` 或 GitHub 页面确认 `protected: true`。

## 4. 合并策略

| 场景 | 方式 | 注意 |
| --- | --- | --- |
| `feature/*`、`fix/*`、`chore/*` → `dev` | Squash merge | PR 标题即最终提交信息；合并后删除分支 |
| `dev → main` | Merge commit | 只在发布日执行；禁止 squash/rebase |
| 发布后 `main → dev` | Merge commit | 用同步 PR，不 cherry-pick |
| 发布后热修 | `fix/*` 从 `main` 切出 → PR 到 `main` → 合回 `dev` | 打补丁 tag |

里程碑 tag：

- `v0.1.0-m1`（D5）打在 `dev`；
- `v0.1.0-m2`（D12）打在 `dev`；
- `v0.1.0`（D15）打在 `main` 的发布合并提交。

## 5. 当前状态

- `dev` 已从 `main` 创建并推送到 `origin`，最新提交为 `2d88186`（PR #2，P1 Squash 合并）；
- `dev` 的 CI 在 PR 与合并后均通过，job 名为 `typecheck / lint / build / test`；
- `main` 保持原有需求/原型基线提交，最新提交为 `5df8d7f`，未改写历史；
- 截至 2026-12-06，`dev` 与 `main` 在 GitHub 上均为 `protected: true`，规则包含删除保护、禁止非快进推送、必须走 PR、必须通过 CI；
- P2 后端通过 PR #5 Squash 合入 `dev`（合并提交 `a36184b`，2026-12-07），前端与文档通过 PR #6 合入（合并提交 `fe65b6e`），两次 CI 均通过；`dev` 已打 `v0.1.0-m1` tag。
- 计划书假设「`main` 仍只有初始提交」，但仓库实际已合入需求文档；以实际历史为准，不做重写。

## 6. 可选：用 API 开启保护

需要仓库管理员权限的 token（不要把 token 写入仓库或日志）：

```powershell
$token = $env:GITHUB_TOKEN
$headers = @{
  Authorization = "Bearer $token"
  Accept        = 'application/vnd.github+json'
  'User-Agent'  = 'LearnFlow'
}

$body = @{
  required_status_checks          = @{ strict = $true; contexts = @('typecheck / lint / build / test') }
  enforce_admins                  = $true
  required_pull_request_reviews   = @{ required_approving_review_count = 0; dismiss_stale_reviews = $true }
  restrictions                    = $null
  required_conversation_resolution = $true
  allow_force_pushes              = $false
  allow_deletions                 = $false
} | ConvertTo-Json -Depth 5

Invoke-RestMethod -Method Put `
  -Uri 'https://api.github.com/repos/dinosuar-bro/LearnFlow/branches/dev/protection' `
  -Headers $headers -ContentType 'application/json' -Body $body
```

`main` 重复一次，把 URL 中的 `dev` 改为 `main`。开启后立即验证：普通账号直接 `git push origin dev` 应被拒绝，必须走 PR + CI。