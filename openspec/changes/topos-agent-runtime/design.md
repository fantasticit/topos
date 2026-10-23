# 设计裁决

## D1 provider 词表取 `@topos/plugin-external-agent` 那份

两边的表：

| 插件                           | 表                                                 |
| ------------------------------ | -------------------------------------------------- |
| `@topos/plugin-external-agent` | `'codex' \| 'claude' \| 'gemini' \| 'antigravity'` |
| `@topos/plugin-team`（旧）     | `['claude-code', 'codex', 'gemini']`               |

**取外部 Agent 那份**，理由不是「它先来的」，是**它是执行的那一侧**：`argv`、流式读者、
`--version` 与认证探测、四家的事件翻译全在那个包里；团队那份只是一张给界面列候选用的名单。
让名单去迁就执行者，映射表就能删——宿主里那张 `externalProviderOf`（`claude-code` → `claude`）
在改完之后退化成恒等函数，随之删除。

**`claude-code` → `claude` 是一次不兼容改名**，写进已存档案里的 `runtime.provider`
会读不动。用户明确「不考虑旧数据兼容」，因此**不做迁移、不留兜底**：`runtimeOf` 照旧对不认识的
provider 抛错，错误消息本身就是那句「不支持的本机 Agent：claude-code」。

## D2 `antigravity` 进来

**明确支持，不含糊。** 它不需要任何新的执行代码：`@topos/plugin-external-agent` 里
`providers/antigravity.ts`、`providers/antigravity-events.ts`、`providers/antigravity-tool.ts`
与 `check.ts` 的 `checkAntigravity` 都已在位，缺省档案表里也已经有一条
（`id: 'antigravity'`、`command: 'agy'`）。把它挡在团队那份名单外面的唯一原因，是那份名单
当初照着「本机发现扫得到的三家」写死了——而本机发现这条路本次整个删掉。

于是 `LOCAL_AGENT_PROVIDERS = ['claude', 'codex', 'gemini', 'antigravity']`，
一个 `antigravity` 运行时可以承载一位团队成员，与另外三家一视同仁。

## D3 「两个插件的组合」落在组合根，不落在插件之间

CLAUDE.md 只认三条横向依赖：`{subagent,team,workflow,context} → work`、`team → subagent`、
`workflow → subagent`。**`team → external-agent` 不在其中，本次也不加。**

今天已经是这么做的：`packages/topos-host/src/member-external-delegate.ts` 住在宿主，
同时 `import type` 两个插件；`packages/topos-plugin-team/package.json` 的依赖表里没有
`@topos/plugin-external-agent`。本次沿用同一条：

- **数据落点**：`@topos/ui` 的 `SurfaceContext` 上新增 `agentRuntimes?: readonly AgentRuntimeOption[]`。
  `@topos/ui` 是两边都依赖的共享包，这一格是**结构类型**（只摆界面用得上的五栏），
  与 `TeamCatalogEntry` 同一形态——页面不必为了列一张候选表去认识外部 Agent 插件的全部形状。
- **填这一格的是组合根**：`packages/topos-app/src/app/composition/WorkspaceRoutes.tsx`
  经 `useAgentRuntimeOptions(props.externalAgents)` 读 `external-agent.list`，把启用着的档案
  映射成候选。
- **缺省一个都不接**：`agentRuntimes` 不给时，运行时表只剩「Topos 内置」一条加已存档案里的远程。
  这是**明确的降级**（界面那行说明写着去哪儿配），不是错误——命令行宿主本来就没有这套端口。

样板取自 `preview.seam`：定义在共享处、提供方由宿主传、缺省不接、不接是降级。

## D4 删掉 `@topos/plugin-team` 自己的本机探测

删的东西：`src/node/local-agent-discovery.ts` 整份、`src/node/index.ts` 上的三处导出、
`CollaborationService.discoverLocal`、`LocalAgentView`、宿主的 `agent.local.discover` 方法与
`AGENT_METHODS` 上那一条、界面上的 `LocalDiscoveryView` 与「本机发现」导航项。

**为什么不是留着当降级**：留着它，「哪些运行时可用」就还是两个主人——用户在运行时那一档
把 Codex 的路径改到另一个版本，扫描仍会把 `PATH` 上那个旧的列出来，而两条都叫「本机 Codex」。
一个说不清哪条作数的列表，比一条都没有更糟。

## D5 Agent 页同时装成品包与自建 Agent——这是一次**有意的反转**

上一轮（`topos-agent-ia` 第 4 步 / 本分支 `87cfd373`）刚把「本工作区的 Agent」那份列表从
Agent 页收进「管理 Agent」那一档，理由是「一类是装进来的成品，一类是工作区自己配的角色，
同名同屏读不出分别」。**本次把它收回 Agent 页**——用户确认过这是本意。

下一个人读到这里时要知道这不是谁改错了。两者怎么分：

- **分成两节，不是一张表**：「随应用提供」在上，「本工作区」在下，各有一个小标题。
- **区别不靠颜色，靠操作入口在不在场**（`control/rules/ux-design-principles.md` §2）：
  成品包改不动也删不掉（它的正文住在包里，`agent.save` 只写 `<ws>/agents/`），那一节卡上
  不摆编辑与删除；本工作区那一节两样都摆。
- **「添加 Agent」只有一处**，在页面标题头右上——它造出来的东西永远落在下面那一节。

上一轮那条裁决作废的原因：把自建 Agent 收进「运行环境」那一组，等于说「一个 Agent 是一种
运行环境」。它不是。运行环境是 Claude Code / Codex 这些**进程**，一个 Agent 是**角色**，
角色挑一个运行环境来跑。这一次的切法按用户来这一页要办什么分：挑一位或造一位（Agent 页），
与照看运行时（运行时那一档）。

## D6 表单版式向「组建 Agent 小队」看齐——并写两个类

两张表单共用同一档两栏版式。**CSS Module 的 `composes` 在用例环境里看不见**（vitest 只发桩
类名，`composes` 不被解析），因此守这条的办法是**并写两个类**：

```
className={`${styles.builderGrid} ${styles.editorGrid}`}      // Agent 表单
className={`${styles.builderGrid} ${styles.teamBuilderGrid}`}  // 小队表单
```

`.builderGrid` 出那一档的栏与间距，两个专有类各出自己那点差异。用例断言两个元素都带
`builderGrid` 这一枚，这条性质才断言得到。

## D7 改名只改面向用户的文字

「外部 Agent」→「Agent 运行时」只动**界面文字与术语表**。内部标识 `external` 一个字节不动：
`external-agent.*` 那套 RPC、`topos.external-agent` 配置命名空间、能力块 id `external-agent`、
会话日志里那些帧——它们进了会话日志，协议 v1 已冻结，改名等于改既有事件形状。

术语表（`control/rules/user-facing-copy.md`）同步登记这一条，好让下一个人写文案时不再写回「外部 Agent」。
