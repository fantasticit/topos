# 待纳管规则

以下规则由维护者核查，Sumi 的纳管流程会报告缺少自动检查或专项评审准则的条目。

## 设计裁决

- `openspec/changes/topos-*` 是**设计决策的唯一载体**（`proposal.md` / `design.md` / `tasks.md` / `specs/*/spec.md`）。**不再走九阶段 OpenSpec 流程**，新工作直接写代码 + 测试；但若要留下提案、裁决或任务清单，必须写成该目录下一份 change。禁止 `docs/superpowers/` 或其它平行 spec/plan 树。改动碰到某条既有裁决时，去对应 change 里读它当初为什么那么定。

## 工作区隔离

- 独占 worktree 的规则正文见 `control/rules/git-workflow.md`「核心原则」与「Worktree 隔离边界」。
