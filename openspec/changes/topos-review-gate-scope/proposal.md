## Why

一次「修复对话展示错乱」的改动（`topos-artifact-collect-guard`）走完流程用了**十余轮独立 review**（其中六轮的处理逐条记在那份 change 的 `tasks.md` 里，其余在会话记录里），换来约 200 行有效实现代码。复盘出四个成因，三个是作者的、一个是门禁的：

1. **做了用户没要的那一半**：自选加了一道收录侧闸门。它带来通知，通知带来文案规则，文案带来降噪，降噪带来作用域，作用域带来跨包的宿主生命周期问题——一个自选动作长成五个，至少 6 轮审查的主要发现出自它，最后被用户一句话全删。**记录在案的那六轮审查（`topos-artifact-collect-guard/tasks.md` 里六个 review 小节）没有一轮质疑过它该不该存在**，因为当时没有任何人被要求问这个问题。
2. **修问题时引入新问题两次**：折叠/去重/裁窗三个作用域，是被 reviewer 逼着分三轮才理顺的。
3. **文本替换静默失败三次**：锚点被 Prettier 重排，`python str.replace()` 无声跳过，而任务清单已经打上 `[x]`；三回都是 reviewer 对账时发现的。
4. **门禁把纯文档提交也算成「需要重审」**：`guard-push-review.mjs` 比的是 HEAD SHA，reviewer 提一句「这段注释写反了」、作者改完再提交就得从头再审。至少 3 轮是这样烧掉的。

值得强调的是：`llm-as-dev.md` §2「不加用户没要的功能」、§3「每一行变更都能直接追溯到用户的需求」**当时就已经写在规则里**。规则不缺，缺的是**执行点**——没有任何环节被要求核对它。

## Intent

把已有规则挂到具体的检查点上，并让门禁只在代码真的变了时才要求重审。

## Scope

- `tools/guard-push-review.mjs` 与它的用例：判据改造。
- `tools/affected-test-targets.mjs`：把上面两个文件登记进精确测试范围（不登记的话，改推送门禁本身在 pre-push 时一条用例都不跑）。
- `openspec/changes/topos-plugin-automation/handoff.md`：那一行复述旧判据的话由本次改动变成过期描述，同步改正。
- `control/rules/llm-as-judge.md` / `control/rules/git-workflow.md` / `control/rules/llm-as-dev.md` / `control/rules/ux-design-workflow.md`：四条规则。
- 不动任何产品代码，不动 CI（本仓没有 CI），不改 `ALLOW_UNREVIEWED_PUSH` 逃生舱的语义。

## What Changes

- 门禁判据：HEAD SHA 相等 → **从已 review 那次到现在有没有碰过代码路径**。
- 评审维度新增**范围**与**对账**，并排在正确性之前；`git-workflow.md` 固化 reviewer 必查清单的顺序。
- `llm-as-dev.md` 新增 §3.5：改文件要么用会报错的方式，要么改完 `grep` 自验。
- `ux-design-workflow.md`：UX 初稿与界面实现分属两个提交，让先后由 git 历史证明。

## Non-goals

- **不放宽「建议级发现必须当轮处理」**。作者在方案里提过这个口子，用户批准的四条里没有它，第一轮 review 也把它作为越界项点了出来——已移出（见 `design.md` 的 D4）。
- 不引入 CI，不给门禁加新的逃生舱。
- 不做「pre-push 失败时记录失败用例名」（同样是提过但未获批准的第五条）。
