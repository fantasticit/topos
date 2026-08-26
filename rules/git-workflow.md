---
inclusion: always
---

# Git 分支工作流规范

## 核心原则

1. 禁止直接在 `main` 分支上开发
2. 所有功能开发和 bugfix 必须在 feature 分支上进行，通过 PR 合并回中心仓 main
3. 支持 Fork 工作流和直接 Clone 工作流（见下「Remote 约定」）

## Remote 约定

| 工作流       | `origin`  | `upstream` | 中心仓 remote |
| ------------ | --------- | ---------- | ------------- |
| Fork（推荐） | 个人 fork | 中心仓     | `upstream`    |
| 直接 Clone   | 中心仓    | 不存在     | `origin`      |

AI 工具通过 `git remote get-url upstream` 是否成功来判断当前工作流，自动选择正确的中心仓 remote（下文用 `$CENTRAL` 表示）。

## 分支命名

| 类型 | 格式                    | 示例                            |
| ---- | ----------------------- | ------------------------------- |
| 功能 | `feat/<feature-name>`   | `feat/calendar-view`            |
| 修复 | `fix/<bug-description>` | `fix/date-timezone-consistency` |
| 重构 | `refactor/<scope>`      | `refactor/cell-editor-registry` |

## AI 开发流程

当 AI 执行功能开发或 bugfix 时，必须遵循以下流程：

### 1. 开始开发前

```bash
# 同步中心仓最新 main（$CENTRAL = upstream 或 origin）
git fetch $CENTRAL
git checkout main
git rebase $CENTRAL/main

# 从最新 main 创建 feature 分支
git checkout -b feat/<feature-name>
```

### 2. 开发过程中

- 所有 commit 提交到 feature 分支
- 定期 rebase 到最新中心仓 main，尽早发现冲突：

```bash
git fetch $CENTRAL
git rebase $CENTRAL/main
```

### 3. 开发完成后

```bash
# 最终 rebase 确保与最新中心仓 main 兼容
git fetch $CENTRAL
git rebase $CENTRAL/main

# 运行全量测试确认无回归
pnpm -r run typecheck && pnpm -r run lint && pnpm -r run test:coverage

# 推送前强制自审：用独立 review 子代理审查本次改动，处理完发现后记录 review 标记
#   （AI 端由 guard-push-review.mjs 硬门禁，未记录标记即 push 会被 exit 2 阻断）
node tools/guard-push-review.mjs --record

# 推送 feature 分支
git push origin feat/<feature-name>
```

然后创建 PR，base 为中心仓的 main 分支。

### 4. 推送前强制 review（AI 硬门禁）

**推送前必须先用独立 review 子代理审查本次改动**，这是机器门禁而非自觉约定：

1. 用 Agent 工具启动一个全新上下文的独立 reviewer，审查本次改动（`git diff` 相对中心仓 `main`），聚焦最近完成的未提交/已提交工作。Claude 可调用 `pr-review-toolkit:code-reviewer`；Codex 使用独立 review agent，且不得把作者结论预先喂给 reviewer。
2. 按 review 结论修复问题（真问题必须处理；误报可判定后跳过）。
3. 修复完成、`HEAD` 稳定后执行 `node tools/guard-push-review.mjs --record`，把当前 `HEAD` 记为「已 review」。
4. 再 `git push`。此后一旦产生**新 commit**（`HEAD` 变化，含 amend / rebase），标记即失效，需重新审查并重新 `--record`，避免「审完又追加未审代码」被静默放行。

## Commit Message 规范

所有提交使用 Conventional Commits 格式：`<type>: <subject>` 或 `<type>(<scope>): <subject>`。

### 通用结构

- `<type>` 常用：`feat` / `fix` / `refactor` / `chore` / `docs` / `test` / `perf`
- `<scope>` **可选**（`fix` 类型除外，见下），写本次改动覆盖的模块或目录，如 `template-center`、`aggregate-query-builder`、`dashboard`
- `<subject>` 用一句话祈使语动词开头描述本次改动

例：

```
feat: 添加日历视图
refactor(dashboard): split widget registry into per-type modules
docs: 更新贡献指南
chore: bump typeorm to 0.3.20
```

### `fix` 类型的额外要求

`fix` 提交是事故归档 — 未来排查类似问题的人会沿着 commit 历史回溯。所以必须满足：

1. **必须声明 `<scope>`**，定位到本次改动覆盖的模块或目录：
   - ❌ `fix: 模板预览偶发 "Column not found" 404`
   - ✅ `fix(template-center): 模板预览偶发 "Column not found" 404`

2. **标题写「业务现象」，而不是「修了什么代码」**
   - ❌ `fix(template-center): adjust column id remap`
   - ✅ `fix(template-center): 模板预览偶发 "Column not found" 404`

3. **正文必须包含三块**：
   - **根因**：bug 实际为什么会发生，写到具体文件:行号或具体调用链。不要写"修了某某 bug"这种循环描述。
   - **修复方式**：本次提交怎么改的，配合根因看为什么这个改动有效。
   - **修复范围**：明确标注「根除」还是「最小修改」：
     - **根除**：覆盖了根因的所有触发路径，类似场景下不会再触发。
     - **最小修改**：只解决用户当前遇到的现象，根因本身仍可能在其他路径下被触发；必须说明留下了哪些已知未覆盖场景，以及为什么选择最小修改（紧急上线 / 范围太大需要单独 spec / 涉及外部依赖等）。

### `fix` 提交示例

```
fix(template-center): 模板预览偶发 "Column not found" 404

根因：clone.service.ts:255 在恢复 dashboard 全局筛选时，把 forward 阶段
本应是 logicalName 但实际存为 UUID 的字段（content-builder.service.ts:188）
直接塞回新 dashboard 的 filter.field，导致引用了源库中已不存在的列 UUID。

修复：在 backward 路径上对 columnLogicalName 做 fallback —— 先按
logicalName 查 columnKeyToId，命中失败再按 UUID 在源-新表的 column
映射里反查；都不命中则丢弃该筛选并打 warn。

范围：根除 dashboard 全局筛选这一条路径；不覆盖 widget config 内部的
列 UUID 重写（那条路径未受本 bug 影响，且已有 widget-config-rewriter
单测覆盖）。
```

## 提交 / 推送前的自动校验

git 操作没有专用 skill，机器门禁由以下各层兜底（详见 `rules/coding-standards.md` §1.7）：

- **commit 前**：`.husky/pre-commit` → `lint-staged` 对暂存文件跑 ESLint（`--fix --max-warnings=0`）+ Prettier + 禁外键 + 禁占位内容检查，未过不允许提交。
- **push 前**：`.husky/pre-push` 精确读取本次推送的文件，并由 pnpm 枚举实际工作区。仅测试改动只跑所属包；产线、配置或资产改动跑所属包、运行时反向依赖、清单化集成测试与直接读其他包源码的审计测试；根依赖文件或任一工作区 `package.json` 变化才跑所有工作区测试。为保证测试对象就是待推内容，非当前 `HEAD` 的 ref 与存在未提交改动的工作树会被拒绝，需检出并清理后分别推送；远端基线尚未 fetch 时会给出明确命令而不是猜测范围。
- **push / PR 后**：`.github/workflows/ci.yml` 跑 `lint` + `typecheck` + `test` + `check:no-fk` + `check:no-placeholder`；变异测试是有效专项门禁。性能与视觉工作流目前仍有 TODO，只是流程骨架，不得视为有效门禁。
- **Claude / Codex 分支门禁**：`.claude/settings.json` 与 `.codex/hooks.json` 的 `PreToolUse` 钩子在每次 Bash 执行前跑 `tools/guard-git-branch.mjs`，检测到「在 main 上 commit」或「push 到 main」即 `exit 2` 阻断（白名单操作可设 `ALLOW_MAIN_GIT=1` 放行）。其它端仍靠 Git hook + CI + 人审兜底。
- **Claude / Codex 推送前 review 门禁**：同一 `PreToolUse` 钩子还跑 `tools/guard-push-review.mjs`，检测到真实 `git push`（排除 `--dry-run` / `-n`）而当前 `HEAD` 尚无「已 review 记录」（`<git-dir>/topos-review-ok` 内容 == `HEAD` SHA）时即 `exit 2` 阻断。审查通过后由 `node tools/guard-push-review.mjs --record` 写入标记（详见上「4. 推送前强制 review」）。确需跳过时设 `ALLOW_UNREVIEWED_PUSH=1` 放行。

rebase 同步主干、运行全量测试、创建 PR 等动作按本文件流程由开发者（或 AI）手动执行。

> ⚠️ 上述钩子是质量门禁，**AI 一律不得用 `--no-verify` / `-n` / `HUSKY=0` / `--no-hooks` 等方式跳过**（见下「禁止行为」）。

## 禁止行为

- ❌ 直接在 main 分支上 commit 功能代码
- ❌ 直接 `git push` 到中心仓 main
- ❌ 在 feature 分支上用 `git merge` 同步主干（用 `git rebase $CENTRAL/main` 代替）
- ❌ 开发完成后不 rebase 就推送
- ❌ fork 用户将中心仓 remote 命名为 `upstream` 以外的名字
- ❌ **AI 严禁使用 `--no-verify`（及等价的 `-n`、`HUSKY=0`、`--no-hooks` 等）绕过 commit / push 钩子**：钩子是质量门禁（ESLint / Prettier / 禁外键 / 分支保护），AI 不得自行跳过；钩子报错应修复问题本身，而非绕过校验。确有特殊需要时由人类开发者手动执行并自负其责。
- ❌ **AI 不得为绕过推送前 review 门禁而擅自设 `ALLOW_UNREVIEWED_PUSH=1` 或直接 `--record` 而不实际跑独立 review agent**：该逃生舱面向人类开发者的特殊场景（紧急推送 / 纯配置改动），AI 必须先真正完成 review 再 `--record`。

## 允许的 main 直接操作

以下操作可以直接在 main 上进行：

- ✅ 修改 steering 规则文件（`.kiro/steering/*.md`）
- ✅ 修改 CI/CD 配置
- ✅ 更新 `.gitignore`、`.prettierrc` 等工具配置
- ✅ 紧急 hotfix（需在 commit message 中标注 `hotfix:`）

## 为什么

直接在 main 上开发会导致：

1. 其他人基于旧 main 的 PR 合并时静默覆盖你的代码（已发生过）
2. 无法通过 PR review 发现冲突
3. 无法利用 CI 在合并前验证兼容性

推荐 Fork 工作流，因为它从机制上杜绝了对中心仓的直接推送。直接 Clone 用户需要自行遵守分支纪律。
