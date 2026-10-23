# Topos 开发原则

本文件是 Sumi 向 AI 工具送达的项目原则索引。规范正文以仓库根 `AGENTS.md`、`rules/` 和对应的 `openspec/changes/topos-*` 裁决为准；遇到细节或冲突，读取原文，不在这里建立第二份真相。[plugin:core/agent-rules]

## 架构边界

- Topos 是领域无关的 agent 运行时。运行时资产和平台不得吸收宿主业务或具体插件知识；插件也不得读取平台内部、拼接平台存储布局或绕过声明调用别的插件。修改前读 `rules/plugin-boundary.md`，保留该规则指向的验收门禁。[plugin:core/agent-rules]
- `@topos/cli` 与 `@topos/host` 是组合根，只有组合根具体化能力接缝。作用域按用户、工作区、会话、运行分层，引用只向上。新增接缝前核对 `packages/topos-core/src/composition/seams.ts` 与 `openspec/changes/topos-core-foundation/design.md`。[plugin:core/agent-rules]
- 会话事件是可重建的持久事实。进入模型请求的内容必须先写入会话日志；存储分别使用追加事件、内容寻址 blob 和原子文档三个面。协议主版本变更与会话目录断代按当前 `AGENTS.md` 执行。[plugin:core/agent-rules]
- 插件启用以发行清单和 `resolvePluginEnablement` 为准，必需与可选依赖按 manifest 区分。改插件时从真实注册、激活和宿主调用路径验收，不把静态包依赖误当成运行期依赖。[plugin:core/agent-rules]

## 实现与验收

- 先读相关源码、测试、配置与既有裁决，明确用户可观察的完成条件；保持改动局部，禁止为当前问题复制事实来源或扩大范围。新功能和修复使用 `rules/tdd-workflow.md` 的 Red → Green → Refactor → Wire；Wire 要从真实入口证明新路径被调用。[plugin:core/agent-rules]
- 技术故障先按 `systematic-debugging` 定位根因；完成结论、提交或 PR 前按 `verification-before-completion` 运行新鲜的验证并检查输出。测试断言行为而非文案、颜色或实现细节。[plugin:core/agent-rules]
- 日常校验先运行直接受影响的用例与包级门禁；只有仓库门禁、改动风险或局部证据要求时才扩大到全仓。`rules/general-guidelines.md` 与现有 `tools/pre-push.mjs` 决定测试范围，Sumi 的 `check` 不重复启动全量测试。[plugin:core/agent-rules]
- 新功能或修复在独占 worktree 内完成；遵守 `rules/git-workflow.md` 的分支、钩子和独立审查要求。AI 不使用跳过钩子的参数或变量。[plugin:core/agent-rules]
- 涉及用户界面时先按 `rules/ux-design-workflow.md` 留存初稿和 change 记录，再实现；样式与措辞分别遵守 `rules/frontend-theming.md`、`rules/user-facing-copy.md`。[plugin:core/agent-rules]

## Sumi 的职责

- 改动前通过 `node ./control/bin/sumi.cjs context <路径...>` 获取适用约束；改动后运行 `node ./control/bin/sumi.cjs run check` 并处理简报。此入口检查规则送达、控制文档、适配漂移和治理状态；包级行为测试仍由 Topos 原有的精确用例与推送门禁执行。[plugin:core/agent-rules]
