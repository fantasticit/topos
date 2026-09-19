# 任务

## 第 1 步｜统一运行时事实（不动界面）

- [ ] `LOCAL_AGENT_PROVIDERS` 改成 `['claude', 'codex', 'gemini', 'antigravity']`（D1 / D2）
- [ ] 删 `src/node/local-agent-discovery.ts` 与 `src/node/index.ts` 上的三处导出
- [ ] 删宿主 `agent.local.discover` 与 `AGENT_METHODS` 上那一条
- [ ] 删宿主 `externalProviderOf`（改名之后退化成恒等）
- [ ] 删 `CollaborationService.discoverLocal` / `LocalAgentView` / `LocalDiscoveryView`
- [ ] 两处 `--version` 探测合一，留 `@topos/plugin-external-agent` 的 `check.ts`

## 第 2 步｜改名 +「Agent 运行时」成为唯一真相

- [ ] 「外部 Agent」→「Agent 运行时」（导航、标题头、说明）
- [ ] 删「本机发现」导航项（与第 3 步是同一刀）
- [ ] `rules/user-facing-copy.md` 术语表登记这一条

## 第 3 步｜运行时候选改读那份配置

- [ ] `@topos/ui` 的 `SurfaceContext` 新增 `agentRuntimes`（`AgentRuntimeOption`）
- [ ] `runtimeChoicesOf` 改签名：吃 `AgentRuntimeOption[]`，不再吃扫描结果
- [ ] `AgentEditorView` 不再 `discoverLocal`，候选与模型缺省都来自那份配置
- [ ] `@topos/app`：`useAgentRuntimeOptions` 读 `external-agent.list`，在 `WorkspaceRoutes` 喂进去
- [ ] 正面钉住：改了运行时那一页的命令，创建 Agent 时选到的就是新的那个

## 第 4 步｜Agent 页加「添加 Agent」，列表与入口回到那一页

- [ ] 删「管理 Agent」导航项
- [ ] Agent 页分两节（成品包 + 本工作区），标题头右上「添加 Agent」
- [ ] 表单两栏版式与小队表单并写同一枚 `builderGrid`（D6）
- [ ] 把 D5 那次「有意的反转」写进 `design.md`

## 已知口子

- **`@topos/plugin-team` 不再读得出「这台机器上装了什么」**。运行时那一档的缺省档案表给的是
  三条**待确认**的记录（Claude Code / Codex / Antigravity CLI），用户要自己点一次「检查」。
  这比从前那次自动扫描少一步，换来的是「哪些运行时可用」只有一个主人。
- 旧档案里 `runtime.provider === 'claude-code'` 的会读不动（用户明确不要兼容）。
