# 派生运行不重跑工具装配

## 症状

`main` 上**派不出去专家、也派不出去团队成员**。

- 子代理那条路：回报一句「专家执行时出错：DUPLICATE_TOOL_NAME：最终工具表中重复注册 Skill」，
  那次派发整个失败；
- 成员那条路：**根本不回来**——装配抛在起步阶段，结论永远不上黑板，工作项停在进行中，
  一直等到墙钟上限才被掐掉。屏幕上看到的是"它卡住了"，不是"它失败了"。

`@topos/host` 上 8 条集成用例、`@topos/plugin-team` 上 26 条因此常红。

## 根因：一条从没写下来的不变量

派生运行（子代理 / 团队成员）的工具表来自 `inheritedTools`，而安装点交下来的是
`createToolSuite` 的**输出**（`subagent/runtime.ts` 的 `inheritedTools: suite.tools`）：

```
内置 + ask + extraTools + toolExtensions 贡献的那些
```

`childAgentConfig` / `memberAgentConfig` 把它按专家白名单裁一遍、填进 `config.tools`，
而 `createToolSuite` 会在 `config.tools` **之上再拼一次**：

```ts
const baseTools = [...(config.tools ?? builtinTools(...)), ...ask, ...(config.extraTools ?? [])];
assertUniqueToolNames(baseTools);
const assembled = appendExtensionTools(run, config, baseTools);   // 扩展再跑一遍
```

于是任何「**由 `extraTools` 或 `toolExtensions` 进来，且在专家白名单里**」的工具会被装
两次，`assertUniqueToolNames` / `finalizeAgentTools` 当场抛。

父代理不撞，是因为它的 `config.tools` 是 `undefined`，走 `builtinTools`——那张表里
既没有 `Skill` 也没有黑板两件套。

## 为什么现在才炸

两个半边落在**同一个提交**（`131489c`，"主题成为插件"那次）：它把 `Skill` 从
`DEFAULT_TOOL_NAMES` 搬进 `@topos/plugin-skill` 的 `toolExtensions`，同时把
`inheritedTools` 提为派生运行工具表的首选来源。单看任一半都对，合在一起就撞。

撞的不止 `Skill`：成员那条路上**黑板两件套**（`blackboard_write` / `blackboard_read`，
`teamToolExtension` 贡献、又是白名单的点名豁免）**永远在**，因此成员派发是无条件失败的，
与专家白名单里写了什么无关。

## 裁决

**派生运行不重跑工具装配**：`childAgentConfig` 与 `memberAgentConfig` 显式把
`toolExtensions` 与 `extraTools` 置空。

### 为什么不在 core 里跳过重名

`DUPLICATE_TOOL_NAME` 是故意存在的闸——两个插件抢同一个名字时它是唯一的现形方式。
让 `appendExtensionTools` 静默跳过重名，等于把这次这类 bug 与"两个插件真的撞名"
永久混成一件事。

### 为什么不让 `createToolSuite` 在 `config.tools` 给了时就不跑扩展

太隐晦，而且宿主换整张表时仍然可能想要扩展贡献。装配规则不该按"某个字段给没给"
暗中改变。

### 这不改变任何访问权

扩展与宿主附加的工具**本来就经 `inheritedTools` 进得来**，再由专家白名单裁一次——
与跑不跑扩展无关。`extensions` 口袋里删键那些（`withoutWork`、`memberExtensions`
删子代理键）照旧要删：它还管提示词节与装配标志，是另一回事。
