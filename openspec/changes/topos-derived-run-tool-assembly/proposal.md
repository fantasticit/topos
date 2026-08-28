# 派生运行自己装工具，白名单只在出口裁一次

## 症状

`main` 上**派不出去专家、也派不出去团队成员**。

- 子代理那条路：回报一句「专家执行时出错：DUPLICATE_TOOL_NAME：最终工具表中重复注册 Skill」，
  那次派发整个失败；
- 成员那条路：**根本不回来**——装配抛在起步阶段，结论永远不上黑板，工作项停在进行中，
  一直等到墙钟上限才被掐掉。屏幕上看到的是"它卡住了"，不是"它失败了"。

`@topos/host` 上 8 条集成用例、`@topos/plugin-team` 上 26 条因此常红。

## 根因：一刀多余的预置

`childAgentConfig` / `memberAgentConfig` 曾经把**父运行装配好的工具对象**按专家白名单
裁一遍，预置进派生配置的 `config.tools`。而 `createToolSuite` 会在 `config.tools`
**之上再拼一次**：

```ts
const baseTools = [...(config.tools ?? builtinTools(...)), ...ask, ...(config.extraTools ?? [])];
assertUniqueToolNames(baseTools);
const assembled = appendExtensionTools(run, config, baseTools);   // toolExtensions 无条件再跑
```

那一刀预置因此带来三样东西，**三样都是坏的**：

1. **重复注册。** 任何「由 `ask` / `extraTools` / `toolExtensions` 进来 **且** 在白名单里」
   的工具装两次，`assertUniqueToolNames` 当场抛。`Skill`（`@topos/plugin-skill` 的扩展 +
   专家包默认可选工具，35 位预制专家全中）与黑板两件套（`teamToolExtension` 贡献、
   又是 `MEMBER_ALWAYS_TOOL_NAMES` 里的常在工具，因此**成员派发无条件失败**）各中一发。
2. **静默丢能力。** `blob_read` 是白名单**够不着**的——专家没有办法安全地声明它
   （`composition/agent.ts` 的 `expertScoped` 那段豁免注释写着理由）。预置那一刀把它裁掉，
   而出口那条点名豁免只能从池子里挑；池子里没有，豁免就成了一句空话。
3. **实例绑错运行。** 父运行造的工具烘焙着父运行的身份与作用域：黑板署名取
   `actor.member ?? actor.team`（成员因此把每一条都署成**团队名**）、`blob_read` 认的是
   父会话的定位符、产物溯源盖的是父会话与父运行的戳。

父运行不撞第 1 条，是因为它的 `config.tools` 是 `undefined`，走 `builtinTools`——
那张表里既没有 `Skill` 也没有黑板两件套。

## 为什么现在才炸

两个半边落在**同一个提交**（`131489c`，"主题成为插件"那次）：它把 `Skill` 从
`DEFAULT_TOOL_NAMES` 搬进 `@topos/plugin-skill` 的 `toolExtensions`，同时把
`inheritedTools`（父运行装好的表）提为派生运行工具表的首选来源。单看任一半都对。

**`@topos/plugin-mcp` 半个月前独立撞上过同一条不变量**，并在插件内部用一个只贡献一次的
有状态闩绕了过去（`tool-extension.ts` 那句「派生运行继承父运行已经裁好的工具对象；
再次贡献会绕过派生白名单并制造重复名称」）。也就是说这条错误的形状已经在三处留下痕迹。

## 裁决

**派生运行自己装工具，白名单只在出口裁一次。** 具体是把那一刀预置**删掉**——
`childAgentConfig` / `memberAgentConfig` 不再交 `tools`，只把 `expert.toolNames`
带下去，由 `createAgent` 出口处的 `expertScoped` 裁一次。`toolExtensions` / `extraTools`
一个都不动。

于是：每个槽仍然只贡献一次（重复消失）；每件工具都绑在**这次派生运行自己**的
run / session / 身份上（第 3 条消失）；`blob_read` 由扩展在派生运行里重新贡献、
出口那条豁免重新有效（第 2 条消失）。`@topos/plugin-mcp` 那个闩随之撤掉——它迷惑的
正是这个已经改正的形状，留着会让派生运行手里一个 MCP 工具都没有。

### 被证伪的第一版：给派生配置加 `toolExtensions: undefined` / `extraTools: undefined`

它确实消掉了重复注册，`@topos/host` 8 条也确实变绿——**但它是错的**，独立评审当场
指出：那样做保留了"用父运行的工具实例"这件事，于是上面第 2、3 条不但没修，还从
"一次崩溃"变成了**几处静默错误**（成员的黑板署名全署成团队名，而最终结论那一条因为
显式传名字仍然是对的——现象是"结论署名对、过程中写的全署错"）。记在这里，因为
"它让测试变绿了"在这次是一条**误导性**的证据。

### 为什么不在 core 里跳过重名

`DUPLICATE_TOOL_NAME` 是故意存在的闸——两个插件抢同一个名字时它是唯一的现形方式。
让 `appendExtensionTools` 静默跳过重名，等于把这类 bug 与"两个插件真的撞名"永久混成
一件事。本次改动**一个字都没碰那道闸**。

### 白名单为什么可以只留出口那一刀

`composition/agent.ts` 里 `expertScoped` 上方那段注释自己要求的就是这个形态：
「白名单在出口上过一遍，不在任何一个中间槽上……装配是分槽拼的，而白名单此前只裁
第一个槽」。预置那一刀是**第二处**判定，而它正是三个问题的唯一来源。
