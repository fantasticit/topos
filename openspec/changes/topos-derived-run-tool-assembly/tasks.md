# 任务

## 1. 拆掉那一刀预置

- [x] 1.1 `packages/topos-plugin-subagent/src/child.ts`：删掉 `tools:` 那一行，只留
      `expert: { toolNames }`
- [x] 1.2 `packages/topos-plugin-team/src/member.ts`：同上（**两段各写各的代码**，
      只改一处时宿主里走成员路径的 7 条集成用例仍然全红）
- [x] 1.3 `memberAgentConfig` 的第四个参数就此成为死参数，一并收掉（调用点 6 处）
- [x] 1.4 `packages/topos-plugin-mcp/src/tool-extension.ts`：撤掉那个只贡献一次的闩
      ——它迷惑的正是这次改正掉的形状，留着会让派生运行手里一个 MCP 工具都没有

## 2. 用例

- [x] 2.1 两个包各一份「扩展贡献不再重复注册」：`plugin-subagent` 分
      `toolExtensions` 与 `extraTools` 两组（合起来测就分不出是哪一半在起作用）；
      `plugin-team` 那份的 `extraTools` 一半由既有的
      `member.test.ts` 的 `runMember('审阅', [], [FAKE_SKILL])` 守着，注释里点名说了
- [x] 2.2 每组配一条「那个工具确实还在专家手里」：把工具表弄空同样能让"只有一个"
      那条绿，而那会把能力一起弄没
- [x] 2.3 `plugin-team` 新增「白名单外的工具一个都拿不到」：出口那一刀是**唯一**的
      一刀，得有东西证明它真的在裁，否则这次改动没有任何东西守着它没放宽权限
- [x] 2.4 `plugin-team` 新增 `member-blackboard-identity.test.ts`：**真的调一次**
      `blackboard_write`，看黑板上落下的 `by` 是成员名还是团队名；外加一条断
      "成员那把工具不是团长那一把"（实例来源）
- [x] 2.5 `plugin-mcp` 新增「派生运行也拿得到远程工具」：同一个 integration 连着
      贡献三次都要给得出来
- [x] 2.6 改判据：`expert-whitelist.test.ts` 与 `subagent-driver.test.ts` 里断
      `child.tools` 的那几条改成断**装配出来的最终表**——那正是 `expert-whitelist.test.ts`
      自己论证过的「判据必须落在装配出来的那张表上，而不是传参」
- [x] 2.7 改判据：`mcp-derived-runtime.test.ts` 此前断的是"派生配置里那个工具**就是**
      主运行那个对象"，那是旧实现的副产物；改成断它名字上写的那件事——连接只开一次、
      三次调用都记在它头上、关一次就全关
- [x] 2.8 变异检验：把预置那一刀加回去 / 把 MCP 那个闩加回去，各只红对应那几条

## 3. 复审（第二轮）后的修正

- [x] 3.1 `mcp-derived-runtime.test.ts` 曾被我改成"同一个对象调三次"——**恒真，什么都
      不测**。改成从主运行 / 子代理 / 成员**各自装配出来的表**里取工具再调，走真
      `createAgent`；那条"是不是同一个对象"的断言删掉（MCP 运行时对同一个远程工具发
      的本来就是同一个实例，断它等于没断）
- [x] 3.2 **`@topos/plugin-mcp` 漏在 `topos-host` 的 vitest 别名表外**，于是本包用例
      读的是它的 `dist`——正是那份配置开头点名的病。补上之后变异检验才有意义
      （加回 MCP 那个闩，`mcp-derived-runtime` 当场红；补之前它是绿的）
- [x] 3.3 删掉两个源文件里**指向被证伪 v1** 的四段注释（「派生运行不重跑工具扩展」
      「`extraTools` 同理」「优先用 `inheritedTools`」「交下来的那份是空表」）。留着它们，
      下一个人会照着把 v1 装回去
- [x] 3.4 `ChildSessionStarterOptions.inheritedTools` / `SubagentSuiteConfig.inheritedTools`
      已零消费者，整条链收掉（含 `suite.ts` 的传递与 `runtime.ts` 的 `Omit`）
- [x] 3.5 `agent-extension-wiring.test.ts` 那条的注释整段作废（它引的变异体已不存在），
      改写成它现在真正守的东西：子代理那次运行的**模型请求**里带着它该有的工具
- [x] 3.6 两份新用例改名 `derived-run-assembles-own-tools.test.ts`——原名
      `extension-tools-not-reassembled` 断言的是裁决的反面（扩展现在就是要重跑一遍）；
      文件头一并改写，并删掉一条绿着的用例上的「这一条现在是红的」

## 4. 验证

- [x] 4.1 全仓 typecheck、lint、`verify-files` 干净
- [x] 4.2 **文件数 / 用例数**：`@topos/host` 160 文件 1132 条（原来 8 条红）、
      `plugin-team` 26 文件 301 条（原来 26 条红）、`plugin-subagent` 27 文件 145 条、
      `plugin-mcp` 12 文件 53 条、`topos-cli` 98 文件 1037 条、core 247 文件、
      app 278 文件。仅剩 `tools` 2 条（macOS `/private/var` 符号链接）在
      `origin/main` 上同样红

## 已知口子

- **规矩没有结构性保证。** 今天只有两个派生运行的装配处（`child.ts` / `member.ts`），
  第三个出现时没有任何东西会提醒它"别预置工具表"。做成结构性的（由 core 转出一个
  派生配置构造器）要先统一那两处不同的形状，不在本次范围里。
- **子代理仍然可能再派子代理，而且深度闸拦不住。** `childAgentConfig` 只删工作项键，
  `subagentAgentExtension` 只看子代理键——白名单里写了 `subagent_start` 的专家在派生
  运行里会真的装出子代理面。

  **这与本次改动完全无关**：`composition/agent.ts` 的 `installAgentExtensions` 收的是
  **合并前**的 `suite`，而 `subagent/runtime.ts` 交下去的 `inheritedTools` 正是这个
  `suite.tools`——也就是说 `subagent_start` **从来就没进过**派生配置的 `tools`，
  改动前一个白名单里写着它的专家同样派得出孙子代理。（先前这条口子里写过"本次把
  '池子里碰巧没有'这个偶然挡板去掉了"，那句话是错的，已删：从来只有一道白名单。）

  更重的一半是**深度闸失效**：`childAgentConfig` 删了工作项键，于是下一层
  `createSubagentSuite` 落到 `publishedWorkStore(run, base)` ——一份**全新的空账本**；
  `registry.ts` 的 `chainDepth` 从空账本上算，每层起的都是根子代理，算出来的深度
  恒为 1，`DEFAULT_MAX_SUBAGENT_DEPTH = 2` 永不触发。**递归无上限。** 两半都早于
  本次改动，成员那条路由 `banned` 显式剔名字挡住，子代理这条今天没有对应的一刀
  ——值得单开一条。

- **`blob_read` 回来了，但没有用例守着。** 三条根因里唯一无人守的一条。读代码可以
  确认它绑对了自己的会话（`plugin-context/src/register.ts` 的
  `createSessionRecordedLocators(run.session.log)`，而 `toolExtensions` 与 spill 键
  经 `...base` 原样带下去），但那是推理不是守卫——要一条把 `@topos/plugin-context`
  接进派生运行的夹具。
- **`team-wiring.test.ts` 那对用例的区分力归零了。** 它的文档把「`banned` 剔名字」
  那一刀的价值系在"`tools:` 会把团长造好的对象原样端过来"上，而那条路没了：现在
  拆掉两道闸中的任何一道，第一条仍然绿。留着 `banned` 当纵深防御没问题，但那段
  文档给它的理由已经作废，得改写。
- **`runtimeWritableRoots: undefined` 在派生配置上仍是半个幻觉。** `Write` / `Edit`
  在**构造期**就把可写根烘焙进工具（`core/tools/fs-write.ts`）。本次改动之后派生运行
  自己造工具，那个字段因此重新生效；但 `packages/topos-plugin-subagent/test/runtime-write-inherit.test.ts`
  断的仍是配置字段而不是工具行为，那条勾的分量没有跟着变。
