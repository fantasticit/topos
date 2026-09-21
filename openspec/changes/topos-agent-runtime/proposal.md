# 「Agent 运行时」归一到一个插件，并重组 Agent 页

## 背景

桌面端「协作中心」那一屏上，同一件事今天有两个主人：

1. **「哪些运行时可用」被扫了两遍、存了两份。** 用户在「外部 Agent」那一档里配好程序路径与
   模型（那份配置住在 `@topos/plugin-external-agent` 的 `topos.external-agent` 命名空间里），
   转头去创建一个 Agent，那个「运行时」下拉**根本不读那份配置**——它走的是
   `@topos/plugin-team` 自己的一次本机扫描（`node/local-agent-discovery.ts`：`PATH`、
   `~/.local/bin`、`~/.nvm/versions/node/*/bin`、macOS 上的 ChatGPT.app，逐个 `--version`）。
   于是用户在那一页配的路径与模型，创建 Agent 时**用不上**。
2. **两份 provider 词表已经漂了。** `@topos/plugin-external-agent` 是
   `'codex' | 'claude' | 'gemini' | 'antigravity'`，`@topos/plugin-team` 的
   `LOCAL_AGENT_PROVIDERS` 是 `['claude-code', 'codex', 'gemini']`——同一个东西两个名字，
   且 `antigravity` 只有一边有。宿主里为此养着一张映射表（`externalProviderOf`）。
3. **左边那列导航里三档说的是同一件事。**「外部 Agent」「管理 Agent」「本机发现」——
   用户读不出它们的分工，而其中两档的内容是另一档的副产品。

用户的原话：「相当于是两个插件组合的功能」——运行时以 `@topos/plugin-external-agent` 为准，
`@topos/plugin-team` 不要再做运行时探测。

## 变更

- **「外部 Agent」改名「Agent 运行时」**（面向用户的文字；内部标识 `external` 不动——它进了
  会话日志，协议 v1 已冻结）。这一档从此是「哪些运行时可用」的**唯一真相**：可以直接 `@`
  它跑任务，也可以基于它创建 Agent。
- **删掉「管理 Agent」与「本机发现」两个导航项**，连同 `@topos/plugin-team` 自己那条探测路
  （`discoverLocalAgents` / `service.discoverLocal` / `agent.local.discover` / `LocalDiscoveryView`）。
  两处 `--version` 探测合一，留 `@topos/plugin-external-agent` 那一处（`check.ts`）。
- **provider 词表合一**，取 `@topos/plugin-external-agent` 那份：
  `'claude' | 'codex' | 'gemini' | 'antigravity'`。**`antigravity` 明确支持**（理由见 design D2）。
- **运行时候选由宿主喂进来**（`SurfaceContext.agentRuntimes`，样板取自 `preview.seam`：
  留位置、提供方由宿主传、缺省一个都不接，不接是明确降级不是错误）。
  **两个插件的组合发生在组合根，不在插件之间**——`@topos/plugin-team` 的 `package.json`
  不新增 `@topos/plugin-external-agent`。
- **Agent 页加「添加 Agent」**，那份「本工作区的 Agent」列表回到 Agent 页，与成品包分两节；
  表单版式向「组建 Agent 小队」看齐（两栏），并在表单里选运行时。

## 不做

- **不做旧数据迁移、不留兜底**（用户明确要求）。既有 `<ws>/agents/*.json` 里
  `runtime.provider === 'claude-code'` 的档案读不动即读不动。
- 不给 `@topos/plugin-team` 加 `@topos/plugin-external-agent` 依赖（CLAUDE.md 只认三条横向依赖，
  `team → external-agent` 不在其中）。
- 不改协议事件形状；本次不抬协议版本（没有新增会话事件）。
