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

## 3. 验证

- [x] 3.1 全仓 typecheck、lint、`verify-files` 干净
- [x] 3.2 `@topos/host` 160/160（原来 8 红）、`plugin-team` 26/26（原来 26 红）、
      `plugin-subagent` 27/27、`plugin-mcp` 12/12、core 247/247、app 278/278

## 已知口子

- **规矩没有结构性保证。** 今天只有两个派生运行的装配处（`child.ts` / `member.ts`），
  第三个出现时没有任何东西会提醒它"别预置工具表"。做成结构性的（由 core 转出一个
  派生配置构造器）要先统一那两处不同的形状，不在本次范围里。
- **子代理仍然可能再派子代理。** `childAgentConfig` 只删工作项键，而
  `subagentAgentExtension` 只看子代理键——于是白名单里写了 `subagent_start` 的专家，
  在派生运行里会真的装出子代理面。这**不是本次引入的**（`expertScoped` 出口那一刀
  只按白名单裁，白名单里有就放行），但本次把"池子里碰巧没有"这个偶然的挡板也去掉了，
  于是它从"两道偶然"变成"一道明确的白名单"。成员那条路由 `banned` 显式剔名字挡住，
  子代理那条路今天没有对应的一刀——值得单开一条。
- **`runtimeWritableRoots: undefined` 在派生配置上仍是半个幻觉。** `Write` / `Edit`
  在**构造期**就把可写根烘焙进工具（`core/tools/fs-write.ts`）。本次改动之后派生运行
  自己造工具，那个字段因此重新生效；但 `packages/topos-plugin-subagent/test/runtime-write-inherit.test.ts`
  断的仍是配置字段而不是工具行为，那条勾的分量没有跟着变。
