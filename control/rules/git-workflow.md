# Git worktree 与分支工作流规范

## 核心原则

1. 禁止直接在 `main` 分支上开发
2. 每项新增功能或 bug 修复必须新建一个独占 worktree 和分支，通过 PR 合并回中心仓 `main`
3. 一项功能或 bug 修复、一个 worktree、一个分支、一个 PR 必须一一对应；不同任务不得共享或复用 worktree
4. 支持 Fork 工作流和直接 Clone 工作流（见下「Remote 约定」）

## Worktree 隔离边界

- 「一项任务」指一个可独立评审、合并或回滚的功能需求或缺陷修复。同一任务的后续对话、补充修改和 review 修正继续使用该任务已有的 worktree，不重复创建。
- 新功能或新的缺陷修复开始时，必须先检查当前仓库状态和现有 worktree，随后从最新中心仓 `main` 新建专属 worktree；**完成隔离前不得修改任何文件**。
- 主检出目录只用于同步、检查和管理 worktree，不承载功能开发或 bug 修复。不得把新任务叠加到已有任务的工作树，即使该工作树当前是干净的。
- 专属 worktree 内只允许出现该任务范围内的改动。发现其他任务遗留的未提交改动时，必须停止写入，保留现场并改用新 worktree；不得擅自移动、暂存、清理或覆盖他人的改动。
- worktree 默认基于最新中心仓 `main`；任务明确依赖尚未合并的分支时，可以该依赖分支为起点，但仍须新建独占 worktree，并在 PR 中说明依赖关系。

## Remote 约定

| 工作流       | `origin`  | `upstream` | 中心仓 remote |
| ------------ | --------- | ---------- | ------------- |
| Fork（推荐） | 个人 fork | 中心仓     | `upstream`    |
| 直接 Clone   | 中心仓    | 不存在     | `origin`      |

AI 工具通过 `git remote get-url upstream` 是否成功来判断当前工作流，自动选择正确的中心仓 remote（下文用 `$CENTRAL` 表示）。每个新的 shell 会话必须先执行下方赋值；`upstream` 与 `origin` 均不存在时立即停止，不得猜测中心仓：

```bash
if git remote get-url upstream >/dev/null 2>&1; then
  CENTRAL=upstream
elif git remote get-url origin >/dev/null 2>&1; then
  CENTRAL=origin
else
  echo '未配置 upstream 或 origin，停止操作。' >&2
  exit 1
fi
```

## 分支命名

分支类型与 commit type 同名：

| 类型 | 格式                    | 示例                             |
| ---- | ----------------------- | -------------------------------- |
| 功能 | `feat/<feature-name>`   | `feat/calendar-view`             |
| 修复 | `fix/<bug-description>` | `fix/streaming-card-flicker`     |
| 重构 | `refactor/<scope>`      | `refactor/local-engines-cleanup` |
| 文档 | `docs/<scope>`          | `docs/readme-control-refresh`    |
| 杂项 | `chore/<scope>`         | `chore/sumi-0.15.0`              |
| 测试 | `test/<scope>`          | `test/task-window-regression`    |

## AI 开发流程

当 AI 执行功能开发或 bugfix 时，必须遵循以下流程：

### 1. 开始开发前

```bash
# 以下名称是示例，执行前替换为当前任务的唯一名称
BRANCH='feat/calendar-view'
WORKTREE='../topos-worktrees/feat-calendar-view'

# 同步中心仓最新 main
git fetch "$CENTRAL" main

# 查看现有工作树，避免目录或分支重名
git worktree list

# 从最新中心仓 main 同时创建专属分支与 worktree；bug 修复改用 fix/... 分支
git worktree add --no-track -b "$BRANCH" "$WORKTREE" "$CENTRAL/main"

# 此后的编辑、测试、提交、rebase 和 push 必须全部在新 worktree 中执行
cd "$WORKTREE"
```

worktree 目录名使用不含 `/` 的分支名变体，例如 `feat-calendar-view`、`fix-date-timezone-consistency`。创建前若发现目标分支或目录已存在，只能在确认它属于**同一任务**后继续使用；否则必须换用能唯一标识当前任务的新名称。

### 2. 开发过程中

- 所有编辑、测试和 commit 都在该任务的专属 worktree 与分支中完成
- 执行命令前确认工作目录指向该 worktree，禁止用 `git -C` 等方式把写操作误投到主检出目录或其他任务的 worktree
- 定期 rebase 到最新中心仓 main，尽早发现冲突：

```bash
git fetch "$CENTRAL" main
git rebase "$CENTRAL/main"
```

### 3. 开发完成后

```bash
# 最终 rebase 确保与最新中心仓 main 兼容
git fetch "$CENTRAL" main
git rebase "$CENTRAL/main"

# 按改动影响面运行类型检查、lint 和行为回归；测试范围遵循 testing.md
# push 钩子会按待推提交执行受影响测试，不要在此重复运行全仓覆盖率

# 在最终提交上生成受影响测试回执。
pnpm verify:affected

# 完成简报派发的独立评审，并重跑到通过。
node ./node_modules/@fantasticit/sumi/dist/bin.js run check --tier runtime

# 推送由 Sumi gate 在待推提交的独立检出中核对，并复用匹配的评审结果。
git push -u origin "$(git branch --show-current)"
```

创建以中心仓 `main` 为基线的 PR，然后发布当前 head 的 Sumi 报告。

### 合并前置条件：`pr-report` 与真机附件

- 推送后必须运行 `node ./node_modules/@fantasticit/sumi/dist/bin.js pr-report <PR 号>`，让 PR 当前 head 上有一条结论为
  「✅ 通过」的报告评论；head 变了就重跑。触及界面路径的 PR 必须以 `--attach` 附上
  `ux-design-workflow.md`「真机证据」要求的截图或录屏。两者都由 `pr-report-gate` 核对，缺任一项
  不得合并。
- **人工例外**（用户本人决定绕过门禁推送或合并）必须留痕：给 PR 打 `gate-exception` 标签，并留一条
  以「例外理由：」开头的评论写明原因；`pr-report-gate` 据此放行并把理由与评论作者写进检查输出。
  没有标签或没有理由评论的「例外」不是例外，是未经审查的合并。
- **UX 评审判 FAIL 的改动不得走例外**：例外只覆盖「证据暂时拿不到」（机器不在手边、真机环境故障），
  不覆盖「评审说它有问题」。要合并，先把 FAIL 修掉。

涉及界面的 PR 必须按 `ux-design-workflow.md` 在描述中内嵌 UX 初稿并链接对应 spec；
使用 `.github/pull_request_template.md` 记录设计版本、实现前归档和实现对照情况。
独立 reviewer 同时核查这项前置要求，存量补录必须明确标注，不能倒填为事前设计。

### 4. 独立评审与结果复用

`runtime` 只产生 `quality` 与 `behavior` 两个独立评审结论：前者核对架构、插件边界、代码质量与范围纪律，后者核对行为、业务不变量、UX 及适用的真机证据。两者均在本次验证回执通过后派发。
`full` 在此基础上增加原有细分专项、安全专项及行为遗漏复审；日常推送保持 `runtime`。
评审依据是当前差异、相关规格和本次验证回执。按简报处理阻断发现，复用 Sumi 仍接受的结论。

`git push` 的 Sumi 门禁校验待推差异。创建 PR 后，`sumi pr-report` 检查实际 PR 的 head 和基线，
同一范围可复用本机推送门禁的成功结果。若范围或证据变化，按简报给出的基线和命令补齐评审。

## Commit Message 规范

所有提交使用 Conventional Commits 格式：`<type>: <subject>` 或 `<type>(<scope>): <subject>`。

### 通用结构

- `<type>` 常用：`feat` / `fix` / `refactor` / `chore` / `docs` / `test` / `perf`
- `<scope>` **可选**（`fix` 类型除外，见下），写本次改动覆盖的模块或目录，如 `conversation`、`composer`、`local-engines`
- `<subject>` 用一句话祈使语动词开头描述本次改动

例：

```
feat: 自动化改用二级页面并复用聊天输入组件
refactor(local-engines,app,contract): 清理 #469、#471 评审后续
docs(conversation): 记录消息操作按钮一致性初稿
chore(sumi): 升级依赖至 0.15.0
```

### `fix` 类型的额外要求

`fix` 提交是事故归档 — 未来排查类似问题的人会沿着 commit 历史回溯。所以必须满足：

1. **必须声明 `<scope>`**，定位到本次改动覆盖的模块或目录：
   - ❌ `fix: 消除卡片显示后流式回复的页面跳动`
   - ✅ `fix(conversation): 消除卡片显示后流式回复的页面跳动`

2. **标题写「业务现象」，而不是「修了什么代码」**
   - ❌ `fix(conversation): 微任务里同步测量虚拟高度`
   - ✅ `fix(conversation): 消除卡片显示后流式回复的页面跳动`

3. **正文必须包含三块**：
   - **根因**：bug 实际为什么会发生，写到具体文件:行号或具体调用链。不要写"修了某某 bug"这种循环描述。
   - **修复方式**：本次提交怎么改的，配合根因看为什么这个改动有效。
   - **修复范围**：明确标注「根除」还是「最小修改」：
     - **根除**：覆盖了根因的所有触发路径，类似场景下不会再触发。
     - **最小修改**：只解决用户当前遇到的现象，根因本身仍可能在其他路径下被触发；必须说明留下了哪些已知未覆盖场景，以及为什么选择最小修改（紧急上线 / 范围太大需要单独 spec / 涉及外部依赖等）。

### `fix` 提交示例

本仓真实提交 `7c954be55`：

```
fix(conversation): 消除卡片显示后流式回复的页面跳动

根因：Markdown 子组件独立提交正文后，绝对定位轮次的画布高度等待 ResizeObserver 更新，文字和贴底补偿错开一帧。

修复方式：在正文 DOM 变化的微任务中同步测量并提交虚拟高度，保留图片等异步尺寸观察与阅读锚点。

修复范围：根除已复现的通用转录测量时序路径。暗色宽窄窗位移36.17px降至0.48px，布局偏移20次降至0；16条现有测试、类型与lint检查通过。桌面原生流式验收尚未完成。
```

## 提交 / 推送前的自动校验

推送首先对**完整 PR 差异与本次推送差异的并集**执行只读 ESLint 和 Prettier 检查，包括 rebase 自动合并、之前已推过而本次未暂存的文件。基础检查失败时，不得进入构建和行为测试。此阶段使用最终 HEAD 的实际文件并打印清单；不依赖工作树是否有未提交改动来选取 lint 范围。完成报告分别说明 lint、类型、构建与行为验证的结果，不能以测试通过代替其他检查。

git 操作没有专用 skill，机器门禁由以下各层兜底（钩子与门禁接线的唯一正文；共享校验脚本 `tools/verify-files.mjs` 封装 ESLint 与占位内容检查，各层调用它或等价命令）：

- **commit 前**（所有人，工具无关，最终防线）：`.husky/pre-commit` → `lint-staged` 对暂存文件跑 ESLint（`--fix --max-warnings=0`）+ Prettier + 禁占位内容检查（`tools/check-no-placeholder.mjs`），之后调用 Sumi `run check --pre-commit`；未过不允许提交。
- **push 前**：先跑 `pnpm verify:affected` 生成与当前 tree 对应的核心测试回执。`.husky/pre-push` 调用 Sumi `gate` 与 `tools/pre-push.mjs`，计划按待推差异选择核心 Vitest、BDD、精确用例与独立审计；桌面原生变更仍用无需打包的测试入口。用例选择与显式深度回归见 [测试看护](testing.md)。只有干净的当前 HEAD 可生成回执；基线未知时先 fetch。钩子核对 Sumi 评审票据后执行 lint / 格式检查及受影响测试检查。
- **push / PR 后**：`.github/workflows/pr-report-gate.yml` 以提交状态 `pr-report-gate` 核对 PR 报告评论与界面附件；它**不跑** typecheck / test / lint，现状与欠账见 `AGENTS.md`「已知欠账」。
- **AI 工具钩子**：`.claude/settings.json` 与 `.codex/hooks.json` 只调用 `control/bin/sumi-hook.cjs`，由 Sumi 挂载 `control/plugins/` 下的项目插件。
  - **分支门禁**：Sumi 处理 Claude Code 和 Codex 的 Bash 事件，以及 Cursor 的 Shell 事件（归一为 Bash），通过 `topos/branch-guard` 跑 `tools/guard-git-branch.mjs`，检测到「在 main 上 commit」或「push 到 main」时，守卫返回退出码 2，由 Sumi 转换为宿主的拒绝响应（白名单操作可设 `ALLOW_MAIN_GIT=1` 放行）。未接入此钩子的工具由 Git 钩子与人工评审兜底。
  - **编辑后校验**：`topos/edit-check` 跑 `tools/verify-hook.mjs`，只校验本次编辑的文件再委托 `verify-files.mjs`，失败把错误回灌给模型。
- **人工**：`pnpm verify`（改动文件）/ `pnpm lint` / `pnpm check:no-placeholder`，随时可跑。

**机器管不到的部分靠上下文加载与人审**，不要误以为「钩子没报错 = 合规」（清单见 `coding-standards.md`「机器管不到的部分」）。

rebase 同步主干、按影响面验证、创建 PR 等动作按本文件流程由开发者（或 AI）手动执行。上述钩子是质量门禁，跳过它们属于下文「禁止行为」。

## 禁止行为

- ❌ 在主检出目录或其他任务的 worktree 中修改新功能或修复 bug
- ❌ 让多个独立任务共享一个 worktree，或把已完成任务的 worktree 直接复用于新任务
- ❌ 在创建专属 worktree 之前修改文件，再把改动搬过去
- ❌ 直接在 main 分支上 commit 功能代码
- ❌ 直接 `git push` 到中心仓 main
- ❌ 在 feature 分支上用 `git merge` 同步主干（用 `git rebase $CENTRAL/main` 代替）
- ❌ 开发完成后不 rebase 就推送
- ❌ fork 用户将中心仓 remote 命名为 `upstream` 以外的名字
- ❌ **AI 严禁使用 `--no-verify`（及等价的 `-n`、`HUSKY=0`、`--no-hooks` 等）绕过 commit / push 钩子**：钩子是质量门禁（ESLint / Prettier / 禁占位内容 / Sumi 检查与评审 / 分支保护），AI 不得自行跳过；钩子报错应修复问题本身，而非绕过校验。确有特殊需要时由人类开发者手动执行并自负其责。
- ❌ **AI 不得为功能开发或缺陷修复（包括紧急 hotfix）设置 `ALLOW_MAIN_GIT=1`**：该变量只允许不构成功能或缺陷修复的 main 白名单维护操作使用，不能作为规避独占 worktree 的逃生舱。

## 允许的 main 直接操作

以下不构成功能开发或 bug 修复的纯维护操作可以直接在 main 上进行：

- ✅ 修改 CI/CD 配置
- ✅ 更新 `.gitignore`、`.prettierrc` 等工具配置

上述文件若实际改动属于新增功能或 bug 修复，仍必须使用独占 worktree。紧急 hotfix 也属于 bug 修复，必须使用独占 worktree 和 `fix/...` 分支，不得作为 main 直改例外。

## 为什么

直接在 main 上开发会导致：

1. 其他人基于旧 main 的 PR 合并时静默覆盖你的代码（已发生过）
2. 无法通过 PR review 发现冲突
3. 无法经 PR 报告门禁与独立评审核对
4. 并行任务的未提交文件、依赖安装、生成物和测试状态会互相污染，导致改动归属与验证结论失真

独占 worktree 把每项任务的文件状态和分支状态物理隔离；推荐 Fork 工作流进一步从机制上杜绝对中心仓的直接推送。直接 Clone 用户需要自行遵守分支纪律。
