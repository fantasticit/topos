# Topos 开发原则

本文件是 Sumi 可按路径查询的项目原则入口。规范正文位于 `control/rules/`；仓库根 `AGENTS.md` 负责路由，架构裁决位于对应的 `openspec/changes/topos-*`。规则目录与入口的完整性由检查步骤维护。[plugin:core/agent-rules] [step:rule-corpus]

## 架构边界

- Topos 是领域无关的 agent 运行时。运行时资产和平台不得吸收宿主业务或具体插件知识；插件也不得读取平台内部、拼接平台存储布局或绕过声明调用别的插件。修改前读 `control/rules/plugin-boundary.md`，保留该规则指向的验收门禁。[plugin:core/agent-rules] [rubric:plugin-boundary#platform-neutrality] [rubric:plugin-boundary#plugin-ownership]
- `@topos/cli` 与 `@topos/host` 是组合根，只有组合根具体化能力接缝。作用域按用户、工作区、会话、运行分层，引用只向上。新增接缝前核对 `packages/topos-core/src/composition/seams.ts` 与 `openspec/changes/topos-core-foundation/design.md`。[plugin:core/agent-rules]
- 会话事件是可重建的持久事实。进入模型请求的内容必须先写入会话日志；存储分别使用追加事件、内容寻址 blob 和原子文档三个面。协议主版本变更与会话目录断代按当前 `AGENTS.md` 执行。[plugin:core/agent-rules]
- 插件启用以发行清单和 `resolvePluginEnablement` 为准，必需与可选依赖按 manifest 区分。改插件时从真实注册、激活和宿主调用路径验收，不把静态包依赖误当成运行期依赖。[plugin:core/agent-rules] [rubric:plugin-boundary#runtime-dependencies]

## 实现与验收

- 先读相关源码、测试、配置与既有裁决，明确用户可观察的完成条件；保持改动局部，禁止为当前问题复制事实来源或扩大范围。新功能和修复使用 `control/rules/tdd-workflow.md` 的 Red → Green → Refactor → Wire；Wire 要从真实入口证明新路径被调用。[plugin:core/agent-rules] [rubric:behavior#scope-and-accounting] [rubric:behavior#end-to-end-wire]
- 技术故障先按 `systematic-debugging` 定位根因；完成结论、提交或 PR 前按 `verification-before-completion` 运行新鲜的验证并检查输出。测试断言行为而非文案、颜色或实现细节。[plugin:core/agent-rules]
- 日常校验先运行直接受影响的用例与包级门禁；只有仓库门禁、改动风险或局部证据要求时才扩大到全仓。`control/rules/general-guidelines.md` 与现有 `tools/pre-push.mjs` 决定测试范围，Sumi 的 `check` 不重复启动全量测试。[plugin:core/agent-rules]
- 新功能或修复在独占 worktree 内完成；遵守 `control/rules/git-workflow.md` 的分支、钩子和独立审查要求。AI 不使用跳过钩子的参数或变量。[plugin:core/agent-rules]
- 涉及用户界面时先按 `control/rules/ux-design-workflow.md` 留存初稿和 change 记录，再实现；样式与措辞分别遵守 `control/rules/frontend-theming.md`、`control/rules/user-facing-copy.md`。[plugin:core/agent-rules] [rubric:ux#design-evidence] [rubric:ux#user-flow] [rubric:ux#copy-and-theme]

## 规范正文

以下文件是各主题的完整规范；处理对应主题时打开原文，Sumi 校验目录和索引的一致性。[plugin:core/agent-rules] [step:rule-corpus]

- `control/rules/project-architecture.md`：包与组合根、运行时关键不变量及领域无关门禁。[plugin:core/agent-rules]
- `control/rules/boundaries.md`：由 Sumi 按任务送达的项目常设边界。[plugin:gov/boundary]
- `control/rules/general-guidelines.md`：通用工作方法与增量验证。[plugin:core/agent-rules]
- `control/rules/coding-standards.md`：代码、测试与静态检查标准。[plugin:core/agent-rules]
- `control/rules/tdd-workflow.md`：Red → Green → Refactor → Wire。[plugin:core/agent-rules]
- `control/rules/governance-debt.md`：设计裁决存放与工作区隔离的待纳管规则。[plugin:core/agent-rules]
- `control/rules/git-workflow.md`：worktree、独立审查与推送。[plugin:core/agent-rules]
- `control/rules/llm-as-dev.md`：实现过程与长任务处理。[plugin:core/agent-rules]
- `control/rules/llm-as-judge.md`：方案与代码审查。[plugin:core/agent-rules]
- `control/rules/frontend-theming.md`：前端主题与颜色约束。[plugin:core/agent-rules]
- `control/rules/ux-design-workflow.md`：界面初稿、归档与验收。[plugin:core/agent-rules]
- `control/rules/ux-design-principles.md`：界面设计原则。[plugin:core/agent-rules]
- `control/rules/user-facing-copy.md`：面向用户的措辞。[plugin:core/agent-rules]
- `control/rules/plugin-boundary.md`：插件与平台边界。[plugin:core/agent-rules]

## Sumi 的职责

- 改动前通过 `node ./node_modules/@fantasticit/sumi/dist/bin.js context <路径...>` 获取适用约束；改动后运行 `node ./node_modules/@fantasticit/sumi/dist/bin.js run check` 并处理简报。delta 档只检查规则与接线；runtime 档另派 UX、插件边界和整体行为的独立评审，并将结论绑定到改动内容。包级行为测试仍由 Topos 原有的精确用例与推送门禁执行。[plugin:core/agent-rules] [rubric:behavior#discriminating-evidence]

- `adopt --status` 用于查看规则、位置、接线与草案债务；纳管流程核对入口、架构和常设边界中的执行者引用，主题细则按本页索引查阅。[step:core/control-docs] [step:rule-corpus]
- 占位内容检查由 Sumi 运行；`pnpm verify:affected` 先生成回执，Sumi runtime 档读取回执。完整插件删包验收仍在修改发行清单或删包闭包时显式运行；编辑后文件验证由 AI 工具钩子调用。[plugin:topos/no-placeholder] [step:tests/affected-receipt] [plugin:topos/edit-check]
- 提交和推送保留 Husky 的暂存区自动修正、按待推引用选择测试、Git LFS 上传，并调用 Sumi 的检查和评审门禁。npm 发布的 Sumi 0.14.5 把这些项目命令报告为接线债务。[step:core/agent-drift] [step:tests/affected-receipt]
