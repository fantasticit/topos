---
inclusion: always
---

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

| 类型 | 格式                    | 示例                            |
| ---- | ----------------------- | ------------------------------- |
| 功能 | `feat/<feature-name>`   | `feat/calendar-view`            |
| 修复 | `fix/<bug-description>` | `fix/date-timezone-consistency` |
| 重构 | `refactor/<scope>`      | `refactor/cell-editor-registry` |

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

# 按改动影响面运行类型检查、lint 和行为回归；测试范围遵循 general-guidelines.md
# push 钩子会按待推提交执行受影响测试，不要在此重复运行全仓覆盖率

# 推送前强制自审：用独立 review 子代理审查本次改动，处理完发现后记录 review 标记
#   （AI 端由 guard-push-review.mjs 硬门禁，未记录标记即 push 会被 exit 2 阻断）
node tools/guard-push-review.mjs --record

# 首次推送当前任务分支并建立跟踪关系
git push -u origin "$(git branch --show-current)"
```

然后创建 PR，base 为中心仓的 main 分支。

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

### 4. 推送前强制 review（AI 硬门禁）

**推送前必须先用独立 review 子代理审查本次改动**，这是机器门禁而非自觉约定：

1. 用 Agent 工具启动一个全新上下文的独立 reviewer，审查本次改动（`git diff` 相对中心仓 `main`），聚焦最近完成的未提交/已提交工作。Claude 可调用 `pr-review-toolkit:code-reviewer`；Codex 使用独立 review agent，且不得把作者结论预先喂给 reviewer。
2. 按 review 结论修复问题（真问题必须处理；误报可判定后跳过）。
3. 修复完成、`HEAD` 稳定后执行 `node tools/guard-push-review.mjs --record`，把当前 `HEAD` 记为「已 review」。
4. 再 `git push`。判据是一条：**标记必须是 `HEAD` 的祖先，且从标记到 `HEAD` 的 `git diff` 全是豁免文件**——只改 `openspec/`、`control/rules/` 下的文档与仓库根说明文件时标记继续有效，并在 stderr 打一行说明；碰了任何源码、工具脚本或 `prompts/` 下的提示词，就必须重新审查并重新 `--record`。**标记不再是祖先时一律重审**（改写标记本身或它的祖先就会这样；改写标记**之后**的提交则仍走正常判定）：门禁不从改写过的历史里推断「改了什么」。判定不了一律当没审过（实践中两档：非祖先、标记内容不是合法的 40 位 SHA；第三条是 `git diff` 自己答不上来，对象库缺 tree 时会走到，处置完全一样）。

### reviewer 的必查清单（每一轮都要过一遍）

方法论在 `llm-as-judge.md`，这里只钉**顺序**——前两条排在正确性之前，因为它们挡掉的是「做得很好但不该做」和「说做了其实没做」：

1. **范围**：改动是否越出用户原话与该 change 的 `Scope` / `Non-goals`？越出的默认判「应移出本 PR」。
2. **对账**：`tasks.md` 里每一个 `[x]`，逐条去实现或用例里找证据；找不到的就是「勾了没做」。实测这一条在一次改动里抓到过三回，全是文本替换静默失败造成的。
3. 其余维度同上。

两条的完整判据与实测教训都在 `llm-as-judge.md` §4。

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

推送首先对**完整 PR 差异与本次推送差异的并集**执行只读 ESLint 和 Prettier 检查，包括 rebase 自动合并、之前已推过而本次未暂存的文件。基础检查失败时，不得进入构建和行为测试。此阶段使用最终 HEAD 的实际文件并打印清单；不依赖工作树是否有未提交改动来选取 lint 范围。完成报告分别说明 lint、类型、构建与行为验证的结果，不能以测试通过代替其他检查。

git 操作没有专用 skill，机器门禁由以下各层兜底（详见 `control/rules/coding-standards.md` §1.7）：

- **commit 前**：`.husky/pre-commit` → `lint-staged` 对暂存文件跑 ESLint（`--fix --max-warnings=0`）+ Prettier + 禁外键 + 禁占位内容检查，未过不允许提交。
- **push 前**：`.husky/pre-push` 精确读取本次推送的文件，并由 pnpm 枚举实际工作区。`@topos/app` 与 `@topos/ui` 中现存的 `*.test.*` / `*.spec.*` 只运行自身；测试删除与共享测试辅助文件保留所属包级回归。产线、样式和工具文件仅在显式登记后运行映射用例。脚本在执行前打印完整命令计划；若界面源码未登记精确用例却将触发整包覆盖率，则在启动测试前阻断并列出漏项，必须补 `TARGETED_TESTS_BY_FILE`；确实需要完整回归的文件才可登记到 `INTENTIONAL_FULL_COVERAGE_FILES`。共享 UI 源码按 `tools/shared-ui-test-targets.mjs` 运行已登记的包内与消费方用例。未登记或目标用例不存在时，测试启动前停止并指出文件。共享 UI 源码不触发下游整包回归。其他产线改动的反向依赖、清单化集成测试与跨包源码审计按原范围补跑。桌面整包门禁使用 `vitest.push.config.ts`，只运行可从源码验证的用例。产物铺设、原生编译与执行由显式运行桌面包完整测试时验证。根依赖清单、工作区配置或无法归属的工作区 `package.json` 变化跑所有工作区测试。根 `package.json` 只新增带命名空间冒号的脚本（如 `verify:affected`，且不以 `pre` / `post` / `pnpm:` 开头）时，按待推提交在各工作区目录里查找新增的脚本名（连同直接或间接调用它的根脚本），只回归引用它们的工作区；改写或删除已有脚本、新增其它名字（可能被包管理器隐式调用，如 `prepare`、`pnpm:devPreinstall`）、根脚本按正则或通配批量调用脚本、其它字段变化、缺失基线或无法解析时仍跑所有工作区；Windows 原生环境不做这项缩小。锁文件按待推提交的前后内容判断：已有 packages / snapshots 记录完整保留且全局设置不变时，只对变化的已知工作区 importer 及其下游回归；共享记录改写或删除、根 importer 变化、缺失基线或无法解析时仍跑全仓。Windows 原生环境不启动依赖 POSIX、Linux 内核或 WSL 的整包套件，改为对全部受影响包执行类型检查；没有类型检查脚本的包运行自身测试，同时运行本次修改或显式登记的行为用例。直接改动的产线包没有同行为用例时立即阻断，禁止静默跳过。共享 UI 的消费用例登记和桌面的无需构建套件也计入该验证。为保证测试对象就是待推内容，非当前 `HEAD` 的 ref 与存在未提交改动的工作树会被拒绝，需检出并清理后分别推送；远端基线尚未 fetch 时会给出明确命令而不是猜测范围。
- **push / PR 后**：`.github/workflows/pr-report-gate.yml` 以提交状态 `pr-report-gate` 核对 PR 当前 head 是否有结论通过的 `sumi pr-report` 评论、界面改动是否带附件（判定在 `tools/check-pr-report.mjs`）。它**不跑** typecheck / test / lint，不得假定 CI 会补跑本地省略的检查；它作为必需检查生效还需在仓库设置里开启（见 `openspec/changes/topos-review-device-evidence/tasks.md`「需要用户执行」）。
- **Claude Code、Codex 与 Cursor 分支门禁**：Sumi 通过前置工具钩子处理 Claude Code 和 Codex 的 Bash 事件，以及 Cursor 的 Shell 事件（归一为 Bash），并通过 `topos/branch-guard` 跑 `tools/guard-git-branch.mjs`，检测到「在 main 上 commit」或「push 到 main」时，守卫返回退出码 2，由 Sumi 转换为宿主的拒绝响应（白名单操作可设 `ALLOW_MAIN_GIT=1` 放行）。未接入此钩子的工具由 Git 钩子、CI 和人工评审兜底。
- **Claude Code、Codex 与 Cursor 推送前审查门禁**：同一前置工具钩子还运行 `tools/guard-push-review.mjs`，检测到真实 `git push`（排除 `--dry-run` / `-n`）而当前 `HEAD` 尚无「已 review 记录」时，守卫返回退出码 2，由 Sumi 转换为宿主的拒绝响应。记录存在 `<git-dir>/topos-review-ok`（内容是通过审查那次的 `HEAD` SHA）；**判据是「标记是 `HEAD` 的祖先，且这段 diff 全是豁免文件」**（改写到标记本身之后就不再是祖先，那时一律重审）：豁免集**正面列举且只有两类**——`openspec/` 与 `control/rules/` 下的文档和插图（`.md` / 图片），以及仓库根的说明文件（`AGENTS.md` / `README.md` …）；**其余一律算代码**，包括 `prompts/` 下的提示词、`openspec/` 里的验收脚本与配置、`.github/`、`.husky/`、`package.json` 与锁文件。豁免范围内的改动沿用上次结论并在 stderr 留声，其余重新阻断。审查通过后由 `node tools/guard-push-review.mjs --record` 写入标记（详见上「4. 推送前强制 review」）。确需跳过时设 `ALLOW_UNREVIEWED_PUSH=1` 放行——它与任何人工例外推送同一留痕要求：PR 打 `gate-exception` 标签并留「例外理由：」评论（见「合并前置条件：pr-report 与真机附件」）。

rebase 同步主干、按影响面验证、创建 PR 等动作按本文件流程由开发者（或 AI）手动执行。

> ⚠️ 上述钩子是质量门禁，**AI 一律不得用 `--no-verify` / `-n` / `HUSKY=0` / `--no-hooks` 等方式跳过**（见下「禁止行为」）。

## 禁止行为

- ❌ 在主检出目录或其他任务的 worktree 中修改新功能或修复 bug
- ❌ 让多个独立任务共享一个 worktree，或把已完成任务的 worktree 直接复用于新任务
- ❌ 在创建专属 worktree 之前修改文件，再把改动搬过去
- ❌ 直接在 main 分支上 commit 功能代码
- ❌ 直接 `git push` 到中心仓 main
- ❌ 在 feature 分支上用 `git merge` 同步主干（用 `git rebase $CENTRAL/main` 代替）
- ❌ 开发完成后不 rebase 就推送
- ❌ fork 用户将中心仓 remote 命名为 `upstream` 以外的名字
- ❌ **AI 严禁使用 `--no-verify`（及等价的 `-n`、`HUSKY=0`、`--no-hooks` 等）绕过 commit / push 钩子**：钩子是质量门禁（ESLint / Prettier / 禁外键 / 分支保护），AI 不得自行跳过；钩子报错应修复问题本身，而非绕过校验。确有特殊需要时由人类开发者手动执行并自负其责。
- ❌ **AI 不得为功能开发或缺陷修复（包括紧急 hotfix）设置 `ALLOW_MAIN_GIT=1`**：该变量只允许不构成功能或缺陷修复的 main 白名单维护操作使用，不能作为规避独占 worktree 的逃生舱。
- ❌ **AI 不得为绕过推送前 review 门禁而擅自设 `ALLOW_UNREVIEWED_PUSH=1` 或直接 `--record` 而不实际跑独立 review agent**：该逃生舱面向人类开发者的特殊场景（紧急推送 / 纯配置改动），AI 必须先真正完成 review 再 `--record`。

## 允许的 main 直接操作

以下不构成功能开发或 bug 修复的纯维护操作可以直接在 main 上进行：

- ✅ 修改 steering 规则文件（`.kiro/steering/*.md`）
- ✅ 修改 CI/CD 配置
- ✅ 更新 `.gitignore`、`.prettierrc` 等工具配置

上述文件若实际改动属于新增功能或 bug 修复，仍必须使用独占 worktree。紧急 hotfix 也属于 bug 修复，必须使用独占 worktree 和 `fix/...` 分支，不得作为 main 直改例外。

## 为什么

直接在 main 上开发会导致：

1. 其他人基于旧 main 的 PR 合并时静默覆盖你的代码（已发生过）
2. 无法通过 PR review 发现冲突
3. 无法利用 CI 在合并前验证兼容性
4. 并行任务的未提交文件、依赖安装、生成物和测试状态会互相污染，导致改动归属与验证结论失真

独占 worktree 把每项任务的文件状态和分支状态物理隔离；推荐 Fork 工作流进一步从机制上杜绝对中心仓的直接推送。直接 Clone 用户需要自行遵守分支纪律。
