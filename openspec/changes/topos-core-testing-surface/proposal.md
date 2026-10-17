# topos-core-testing-surface：给插件测试一个公开的 core 测试入口，删除 `@core` 整目录别名

## 为什么

12 个插件包（work、artifact、automation、context、image-generation、image-understanding、memory、skill、
subagent、team、wiki、workflow）的 `test/` 经 `@core -> ../topos-core/src` 这条整目录别名直接引 core 的
**包内路径**：175 个文件、573 条 import、64 个不同的 core 内部模块（盘点见 design §1）。

这等于把 core 的目录结构当成了契约：core 挪一个文件，12 个包的测试一起红；而 `@core` 只存在于测试解析器里，
包外读者看不出它依赖什么。`plugin-no-platform-path` 门禁（分支 `fix/plugin-platform-path-gate`）目前把
`vitest.config.ts` 里的这条别名放行了，是明知的存量越界。

用户裁决（2026-10-16）：这算插件越界。改为由 core 提供公开测试入口 `@topos/core/testing`，各插件改为引用它，
之后删除 `@core` 别名，门禁不再放行。

## 盘点结论（决定了方案的形状）

1. **86% 的符号出现次数（822/953）在公开入口上本来就有**，只是插件没用。98/175 个文件改 import 路径即可，
   不需要 core 增加任何东西。
2. 公开入口上缺的只有 **20 个符号**，其中 **17 个是同一类东西**：接缝的具体实现与测试夹具所需的零件
   （`createLocalEventStore` 一个就占 42 处）。这些是「夹具」，不是「core 运行时」。
3. 真正在**驱动 core 内部逻辑**的只有 **9 个文件**（`dispatchToolCalls` / `runAgentLoop` / `createModelClient`
   - `CacheAssembler` / `classifyFailure` + `createEventBus` / 两个契约校验器）。它们不该靠扩大测试面解决，
     见 design §3。
4. 插件 `test/support/` 里是**同一批夹具的 5–6 份逐字节副本**（`model.ts` 6 份相同、`loop.ts` 与
   `composition.ts` 各 5 份相同、`agent-fixture.ts` 3 份相同）。这本身就是欠账（`topos-pluggable-core/tasks.md`
   「收口后新增的账」写过「正确的收口是把这类夹具下沉成可发布的测试工具包」）。`@topos/core/testing` 同时还掉这笔账。

## 做什么

- core 新增 `@topos/core/testing` 入口（`src/testing/`，`package.json` 的 `exports["./testing"]`）。
- 12 个插件的测试改引 `@topos/core`、`@topos/core/extension` 等既有公开入口，或 `@topos/core/testing`；
  `test/support/` 里的夹具副本删掉，改引 testing。
- 9 个驱动 core 内部的用例迁走（core 自己的测试 / `plugin-acceptance`）或改写成经 `createAgent` 的集成用例。
- 加两道门禁，保证 testing 面进不了产线代码。
- 最后一片：删 12 个包（加 `plugin-app-theme`、`topos-experts` 两处无人使用的残留）的 `@core` 别名，收紧
  `plugin-no-platform-path`。

## 不做什么

- 不把 core 运行时装配函数（`createModelClient` / `runAgentLoop` / `dispatchToolCalls`）放进 testing。
- 不改协议；testing 面不进协议 v1 的冻结范围（design §5）。
- 不动 core 自己 `test/` 里的夹具（那是 core 的内部事，用 `@/` 别名）。
- 不改任何产线行为；所有改动在测试、门禁、package.json exports 与新增的 `src/testing/`。

## 依赖

- 最后一片依赖分支 `fix/plugin-platform-path-gate`（commit `f08e5076`，**截至本文撰写尚未合入 main**，
  门禁文件 `packages/topos-plugin-acceptance/test/package/plugin-no-platform-path.test.ts` 在 main 上不存在）。
  其余切片不依赖它。
