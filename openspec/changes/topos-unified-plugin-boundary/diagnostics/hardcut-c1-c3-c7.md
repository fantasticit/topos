# 硬切 C1 / C3 / C7 诊断：Context、Artifact、Workflow 领域知识出平台

> 基线：worktree `feat-plugin-hardcut-decisions`，HEAD `13681913`（叠在 PR #234 上），2026-10-07。
> 只做诊断，不改代码。裁决依据：design §23（最高优先级）、tasks §10、migration-ledger 三行、
> `diagnostics/context-owner-next.md`（2026-10-05，其中 §4.B 的 Core switch 删除已落地，本文以现状为准）。
> 平台五包 = core/host/app/cli/desktop；`@topos/ui` 的工具静态表属「工具 legacy v1 展示 fallback」，**由 B1 删除**。
> desktop 对三片扫描均为零命中，下文不再列。

## 0. 总判断（先读）

1. **包名扫描为零是假象**。Workflow 在五包里包名零命中，但 App 仍有 `workflow_load/start` 摘要；Context
   在 Host/App/CLI 包名为零，但 Core/App/CLI 合计 30+ 处按事件名、ReplayEntry kind、control 名、
   拦截器 id 写分支；Artifact 连包名都没归零（Host 4 处生产 import、CLI 1 处、两份 vitest alias、
   两份 `package.json` 依赖）。
2. **v2 断代改变了 C1/C3 的最优解**。§23.3 撤销了「冻结 v1 插件事件不得改名」，因此
   `compaction.summary/started/finished`、`context.pressure`、`artifact.published/superseded` 不必再以
   原生类型留在 Core 再由 owner「解释」；正确做法是 owner 改写为扩展信封 + 封存的
   `modelProjection` / `uiPresentation`（`packages/topos-core/src/session/types.ts:502-510` 已有这两个
   字段），Core 删类型。这比 context-owner-next §4.B/§4.D 设计的「native-event replay projector +
   旁带 receipt」少一整层。
3. **与 B1 的边界必须先钉死**（见 §4.1）：B1 删「兼容机制」（v1 codec、canonical fallback、compat
   receipt/`compatDigest`、`@topos/ui` 静态工具表），**不删仍被当前 owner 写出的原生事件类型**；
   这些类型的改写与删除归 C1/C3，因为没有 owner 侧的替代发射就删类型会让构建断裂。
4. **C3 预估严重偏低**。App 中 ~60 个生产文件、81 个测试文件涉及 Artifact/资料库，资料库页面
   3734 行且深度嵌在 App 外壳（命令面板、会话监视器、`@` 候选、检查器、路由）。建议拆成 C3a/C3b/C3c。
5. **缺的通用原语共 7 个**（§5 汇总），其中 4 个会被 C2/C4/C5/C6 复用，因此 C7 与 C1 应排在 C 组最前。

## 1. C1 Context

### 1.1 精确文件清单

**Core（生产）**

| 位置                                                                                                                                                                                                | 现状                                                               | 去向 / 原语                                                                                                         |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| `core/src/composition/interceptors.ts:83-140` `RUN_INTERCEPTOR_ORDERS`                                                                                                                              | 含 `spill`/`context-compaction`/`context-pressure` 等 9 个具名座次 | 删表；改通用 stage（§5 P1）                                                                                         |
| 同文件 `:142-187` `RunInterceptorOrigin`/`CORE_INTERCEPTOR_ORIGIN`/`PLUGIN_INTERCEPTOR_ORDER_RANGE`/`assertInterceptorOrderAllowed`                                                                 | `<100` 内置特权区、core origin 绕过                                | `registerRunInterceptor`(198) 的 kernel 调用方由 **A3 删除**；剩余只给 `language-reminder` 用，改为它声明平台 stage |
| `core/src/composition/index.ts:203`、`core/src/extension/index.ts:125-134`                                                                                                                          | 转出上表与区间                                                     | 删导出                                                                                                              |
| `core/src/composition/language-reminder.ts:38,75`                                                                                                                                                   | 读 `RUN_INTERCEPTOR_ORDERS['language-reminder']`                   | 改为 `stage: 'final-constraint'`（平台自有，合法）                                                                  |
| `core/src/session/types.ts:195-207,425-474` 三种 `Compaction*Event` 及联合成员                                                                                                                      | 原生会话事件                                                       | Context 改写为扩展事件后删除（§1.2）                                                                                |
| `core/src/session/fork-rebase.ts:190-196` `compaction.summary` 特判                                                                                                                                 | 重绑 `replacesThroughSeq`                                          | 删；通用 `rebaseProjection`(同文件 :143-162) 已覆盖内联 `modelProjection.replace`                                   |
| `core/src/protocol/events.ts:387-397` `ContextPressureEvent`、`:491` KNOWN 表、联合成员                                                                                                             | 原生 agent 事件                                                    | Context 改发 `extensionDisplayEvent`（`protocol/presentation.ts:142`）后删除                                        |
| `core/src/observability/types.ts:347-360,487-510` `compaction-summary`/`compaction-lock`                                                                                                            | 专用 ReplayEntry kind                                              | 删；改通用 `presented` kind（§5 P2）                                                                                |
| `core/src/observability/replay-entry-validation.ts:192-201,281-290`                                                                                                                                 | 两 kind 的 schema 与字段白名单                                     | 同上，换成 `presented` 的白名单                                                                                     |
| 注释：`session/derive.ts:245-246`、`session/model-visible.ts:279`、`session/types.ts:203,432,437`、`index.ts:459`、`interceptors.ts:16,88,117,133`、`language-reminder.ts:23`、`prompt-flags.ts:18` | 点名包或事件                                                       | 改写为中性表述（静态扫描会命中）                                                                                    |
| `core/src/protocol/version.ts:66-74` minor 7 版本史                                                                                                                                                 | —                                                                  | **由 B1 删除/重写**（v2 版本史）                                                                                    |

**App（生产）**

| 位置                                                                                                                                                                                                               | 去向                                                                                                                                                                    |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app/src/features/conversation/data/composer/context-usage.ts`（27 行）、`model/composer/context-usage.ts`（46 行）、`ui/composer/ContextUsagePopover.tsx`（226 行）+ `context-usage-popover.module.css`（139 行） | 整体迁入 `packages/topos-plugin-context/src/surface/composer/`，以 `composer-addon` surface 交付                                                                        |
| `ui/composer/AppComposer.tsx:21,43,326-328,946-948`                                                                                                                                                                | 删 prop 与挂点；挂点改为通用 addon 槽（见 §5 P3）                                                                                                                       |
| `ui/composer/ComposerDock.tsx:21,77,93-111,173-175,212`（`contextUsageRevisionOf`）                                                                                                                                | 删；刷新判据（相位去抖）随 surface 走，surface 已收到 `phase/pulse`                                                                                                     |
| `app/composition/AppWorkspace.tsx:35,197-210,607`；`features/conversation/data/index.ts:1`；`app/composition/subagent-log.ts:8`（注释）                                                                            | 删                                                                                                                                                                      |
| `model/transcript/notice-fields.ts:97-120` `contextPressureFields`                                                                                                                                                 | 删；Context 改发带 `display` 的扩展事件，走既有 `PresentationCard`                                                                                                      |
| `model/transcript/transcript-model.ts:595-600` `KNOWN_EVENT_TYPES` 中 `'context.pressure'`                                                                                                                         | 删该成员                                                                                                                                                                |
| `features/diagnostics/model/session-replay-view.ts:59-60,242-273,388-391,525-568`                                                                                                                                  | 删两 kind 的标签、`compactionDetail`/`COMPACTION_OUTCOME_LABELS`/`compactionLockDetail`、`BODY_KINDS` 成员；新增 `presented` 通用渲染（标题/摘要/状态/字段/可展开正文） |
| `gallery/preview-plugin-dispatch.ts:33-79`、`gallery/app-preview.tsx:45,249-257`                                                                                                                                   | `fixture.context` 改为中性合成插件 + 合成 composer addon                                                                                                                |

**CLI（生产）**

| 位置                                                                                  | 去向                                                                                                                                                        |
| ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cli/src/view/translate.ts:9,466-480` `context.pressure` 分支                         | 删；CLI 缺通用 `display` 渲染（§5 P4），补上后自动显示                                                                                                      |
| `cli/src/report/redact.ts:368-386` 三种 compaction 字段表                             | 删；扩展信封那一键（同文件 ~:388 起）已通用覆盖                                                                                                             |
| `cli/src/render/usage.ts`、`status-bar.tsx`、`repl/commands.ts:42,216` `contextUsage` | **不迁**：它是 RunSummary token ÷ 模型窗口的平台计量，与 Context 插件无关；仅静态扫描需把 `ContextUsage` 列入白名单或改名 `WindowUsage`（建议改名，免误报） |

**Context 包**：`src/events.ts:28-110`（改写为扩展事件 + 内联 `modelProjection`/`uiPresentation`，
replay descriptor 改出 `presented`）、`src/compact.ts:211,254,313,368`、`src/lock.ts:26-117`、
`src/context-usage-control.ts:35`（改按 extType 识别）、`src/pressure.ts:231`（改发 `extensionDisplayEvent`）、
`src/plugin.ts:33-42`（`event` 注册改用新 extType）、`src/register.ts:162-174`（声明 stage 而非读 Core 表）、
`package.json` `declares.surfaces` 加 composer addon、新增 `vite.surface.config.ts`（照抄
`packages/topos-plugin-desktop-pet` 的 surface 构建）。

### 1.2 事件改写的最小形状

- `compaction.summary` → 扩展事件，`extType` 用 B1 定下的 `plugin.<pluginKey>.*` 助手
  （`plugin-contract/src/identity.ts:48 pluginKeyOf`；**不要自造**），内联
  `modelProjection: {version:1, kind:'operation', operation:{kind:'replace', role:'user', replacesThroughSeq, audience?, content:[text]}}`
  ——等价于现 `projectCompactionSummary`，前缀已在落盘文本中，满足「投影不得凭空拼接」。
- `compaction.started/finished` → 扩展事件，`modelProjection: {kind:'none'}`。
- 三者都内联 `uiPresentation: {kind:'descriptor', descriptor}`（转录可见与否由 Context 决定；诊断页走 P2）。
- `context.pressure` → `extensionDisplayEvent({pluginId, name:'pressure', display:{title, tone:'warn', fields:[已用/上限/阈值]}, message})`；
  它本就只是 agent 帧，不落会话日志，无回放义务。
- `maskBoundaryOf`（`session/derive.ts` 209 起）按通用 `replace` 计算，**保留不动**。CLI `ContextUsage` 改名前确认
  `render/index.ts:87-88` 公共导出无外部消费者。

### 1.3 测试删改与新增

删/改（平台）：`core/test/composition/interceptor-order.test.ts:127-205`（具名座次）→ 合成 A/B/C 插件的 stage
排序；`core/test/observability/replay.test.ts`、`replay-entry-validation.test.ts` 的 compaction 断言 → 合成
`presented`；`core/test/session/{fork-rebase,fork,model-visible,run-settled,log}.test.ts` 与
`core/test/loop/scope.test.ts` 中原生 compaction 构造 → 合成扩展事件 + 内联 `replace`；
`core/test/protocol/{events,increments}.test.ts` 的 `context.pressure` → **B1 处理版本史，C1 只删类型断言**；
`core/test/integration/fixtures/sessions/main/events-00001.jsonl` + `expected/main-full.json` 若含原生 compaction 行，
v2 下整份夹具由 **B1 重录**；`app/test/features/conversation/{data/composer/context-usage,ui/composer/context-usage-popover}.test.*`、
`app/test/integration/context-usage-wire.test.tsx`、`model/transcript/context-pressure-visible.test.ts` → 迁入 Context 包；
`app/test/features/diagnostics/{model/session-replay-view,ui/replay-prompt-body}.test.*` → 合成 `presented`；
`app/test/fake-host.ts:25`、`app/test/gallery/preview-plugin-dispatch.test.ts` → 中性夹具；
`cli/test/view/translate.test.ts`、`cli/test/report/redact.test.ts` 的 compaction/pressure 段删除，换通用 display 段。

Red → Green → Wire：

1. Red（core）：合成插件 X 写扩展事件带内联 `replace`(throughSeq=3)，`deriveModelHistory` 遮蔽 ≤3 且注入摘要；
   fork 后 `replacesThroughSeq` 被重绑到子会话序号。Green 后删 `fork-rebase.ts:191` 特判，此用例必须仍绿。
2. Red（core）：projector 返回 `{kind:'presented', title, summary, state, fields, body}` → 平台 DTO 只含白名单字段；
   缺 `title`、带 `seq/at` 信封键、未知字段 → 落 `other` 且仍保留 `seq/eventType/extType`。
3. Red（Context）：`compactSession` 写出的三条记录 extType/`modelProjection` 精确匹配；`lock.ts` 对孤儿锁回收仍成立；
   pressure 发出 `display.fields` 含 estimated/limit，NaN/负数/0 limit 不发（沿用 `limit-sanity.ts`）。
4. Red（App）：静态 ownership——App 生产树不得命中 `context.usage|ContextUsage|context.pressure|compaction`；
   合成 addon 证明 `PluginComposerAddons` 不读 plugin id。
5. Wire（acceptance/host）：真实 Host + 真实 Context 跑一次压缩 → `sessionReplay` 得到三条 `presented`，
   App 诊断页渲染出边界与结局；空 catalog Host 回放同一日志 → 三条 `other`，不丢行；
   CLI 装实际插件集时 pressure 以通用 display 行出现。
6. Wire（surface）：Context active → composer addon 出现且 `plugin.call('context.usage')` 带正确 owner/workspace/session；
   owner absent/revoked → addon 不渲染、无 control 调用；快速切会话丢弃旧响应。
7. 变异（只针对新增门禁）：恢复 Core 具名座次 / 让未知 stage 落缺省位 / 去掉 `presented` 字段白名单，
   各自目标用例精确红。

### 1.4 关闭判据验证命令

```bash
cd /Users/custw/Documents/code/topos-worktrees/<c1-worktree>
# 静态：领域字节
rg -n "compaction|context\.pressure|context\.usage|ContextUsage(Popover)?|contextPressure|RUN_INTERCEPTOR_ORDERS|context-compaction|context-pressure|'spill'|blob_read|@topos/plugin-context|topos-plugin-context" \
  packages/topos-{core,host,app,cli,desktop}/{src,gallery} -g '!**/dist/**'   # 期望 0（CLI WindowUsage 改名后）
# 删包构建（在一次性 worktree 里做）
rm -rf packages/topos-plugin-context && jq 'del(..|objects|select(.package=="@topos/plugin-context"))' \
  distribution/topos-plugin-bundles.json > /tmp/b.json && mv /tmp/b.json distribution/topos-plugin-bundles.json \
  && pnpm install --offline && pnpm -r --filter '!@topos/plugin-acceptance' run typecheck && pnpm -r --filter '!@topos/plugin-acceptance' run build
# 空 catalog + owner 行为
pnpm --filter @topos/plugin-acceptance exec vitest run test/host/session-replay-rpc.test.ts test/host/context-usage-control-wire.test.ts test/package/context-platform-ownership.test.ts
pnpm --filter @topos/plugin-context test
```

`context-platform-ownership.test.ts:18-26` 目前只扫 host/app/cli 且只认包名；须把 `PLATFORM_ROOTS` 扩到五包、
`CONTEXT_OWNER_PATTERN` 扩为上面的领域字节正则（这是本片新增门禁，需做一次变异）。

### 1.5 UX

- composer addon 涉及挂点与浮层位置变化（现在是输入框工具条内的圆环 + popover；通用 addon 是独立一行 inline
  iframe），**必须先出 UX 初稿**：圆环位置、popover 溢出 iframe 的方式、加载/错误/会话切换/窄宽/减少动态效果。
- `context.pressure` 由 notice 行改为 `PresentationCard`：视觉会变（卡片 vs 行），**需初稿**；若用 P4 让
  descriptor 声明 `variant:'notice'` 渲染成现有 notice 行，则可「以前后截图做等价证据」。
- 诊断页 compaction 两档：纯搬迁且文字/展开行为不变 → 以前后截图做等价证据。

## 2. C3 Artifact

### 2.1 精确文件清单

**Core**

| 位置                                                                                                                                                                   | 去向                                                                                                                                                           |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `core/src/protocol/events.ts:289-360`（`ArtifactPreviewView`/`ArtifactView`/`ArtifactPublishedEvent`/`ArtifactSupersededEvent`）、`:423-424`、`:489-490`               | Artifact 改发扩展 display 事件后删除（边界见 §4.1）                                                                                                            |
| `core/src/tools/types.ts:71,79`、`loop/failure.ts:66-67`、`observability/replay-entry-validation.ts:49-50` `'artifact-not-found'/'artifact-cleaned'`                   | 并入已有 `resource-not-found`，新增中性 `resource-removed`；`plugin-artifact/src/tools/artifact-read.ts` 改用；App `session-replay-view.ts` 对应文案改为中性码 |
| `core/src/preview/{types,seam,index,text-excerpt}.ts`、`index.ts:515` `ArtifactPreview`                                                                                | **不是领域知识**（`preview.seam` 是平台接缝），但会被字节扫描命中；机械改名 `FilePreview`（host `image-preview.ts`/`office-preview.ts` 同步）                  |
| 注释：`index.ts:497`、`preview/types.ts:19`、`composition/index.ts:138`、`interceptors.ts:26`、`composition/tools.ts:63`、`tools/index.ts:109`、`tools/registry.ts:44` | 中性化                                                                                                                                                         |

**Host**（与 C8 冲突，见 §4.2）

| 位置                                                                                                   | 去向                                                                                                                          |
| ------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| `host/src/external-output-files.ts:3,51-87`（查重、复用、`library.publish`、`artifactPublishedEvent`） | owner 半边进 Artifact 新 control `library.publish-file`；调用半边进 `@topos/plugin-external-agent`，经 P6 跨插件 control 调用 |
| `host/src/external-file-versions.ts:1-35`（按 `origin.tool==='external_agent'` 恢复 supersede）        | 同上，Artifact control `library.restore-versions`                                                                             |
| `host/src/external-file-references.ts:7,91-99`（`library.get/fetch`）                                  | Artifact control `library.fetch-reference`                                                                                    |
| `host/src/external-presentation.ts:1,23,82`                                                            | 删 `artifactSupersededEvent` import；Host 只留会话 open/append/emit 端口                                                      |
| `host/package.json:45`、`host/vitest.config.ts:93`                                                     | 删依赖与 alias                                                                                                                |
| 注释：`external-file-scope.ts:81`、`control.ts:102,145`、`workspace-files.ts:6-7`                      | 中性化                                                                                                                        |

**App**（约 60 个生产文件；按三层划分）

- 转录层（C3b）：`model/transcript/transcript-model.ts:261-288,550-590`（`artifact.superseded/published` 分支与 `applyArtifact`）、
  `transcript-types.ts:137,167,172`、`transcript-artifacts.ts`（177）、`transcript-images.ts`（34）、
  `ui/transcript/{ArtifactShelf(190),ImageArtifactGrid(223),ImageArtifactTile(191),ArtifactFileIdentity(114),InlineFilePreview(209),inline-file-state,thumbnail-source}.tsx`、
  `AppTranscript.tsx`（68 处命中）、`app-transcript.module.css`。→ 改名为通用「文件块」渲染器（`FileShelf` 等），
  输入换成 P5 `files` display block；视觉不动。
- 资料库页（C3c）：`features/library/**`（3734 行）。其中 `ui/{CodePreview,MonacoCodePreview,HtmlPreview,PptxPreview,DiffView,LibraryTextPreview,LibraryPreviewBody,LibraryTruncationNotice}`、
  `model/{library-preview*,monaco-preview-language,text-diff}` 是**通用文件预览**（`features/workspaces/ui/WorkspaceFileBrowser.tsx` 也用），
  迁到 `@topos/ui`（或 App `features/file-preview`）保留为平台；其余（`AppLibrary`、`library-columns/hierarchy/tree/dedupe/index/live/explain/parse/commands`、
  `LibraryOverlays`、`use-library-selection`、`LazyLibraryPane`）迁入 Artifact `workspace` surface。
- 外壳接线（C3c）：`platform/host/contracts/artifact-listings.ts`（45，`LibraryRow`/`ArtifactThumbnail` DTO）、
  `app/composition/{app-flows,compose-library-task,conversation-monitor-model,ConversationInspector,ConversationMonitor,ConversationWorkspace,host-actions,idle-preload,lazy-routes,live-fallbacks,live-state,use-root-derivations,use-session-library,use-workspace-navigation,workspace-commands,WorkspaceOverlays,WorkspacePalette,WorkspaceRoutes}`、
  `app/app-props.ts`、`features/command-palette/model/palette-results.ts`、`features/conversation/model/{session-artifacts,session-files,composer/composer-files}.ts`、
  `ui/composer/ComposerDock.tsx`（`@` 候选）。→ 改读 P7 通用「文件来源」。
- gallery：`gallery/{app-preview,fixtures,pane,preview-plugin-dispatch}.tsx`（`app-preview.tsx:405` 含包名）。

**CLI**

| 位置                                                                                                                                                                                                                                                                      | 去向                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `cli/src/render/artifact.ts:1-9`（从 owner 再导出 `artifactHeadline/excerptLines/formatBytes/supersededText`）                                                                                                                                                            | 删；`formatBytes` 平台自持一份通用版                                       |
| `cli/src/view/translate.ts:30,446-459`、`render/types.ts:292-372,427-469`、`render/model.ts:28-35,402-440,551-554`、`render/artifact-row.tsx`、`render/repl-app.tsx:31,92-95`、`render/index.ts:13-18,127-133`、`commands/plain.ts:12,103-112`、`render/session-model.ts` | 删专用 view/frozen 类型；由 P4 通用 display 行 + P5 files 块的终端渲染接管 |
| `cli/package.json:45`、`cli/vitest.config.ts:74`                                                                                                                                                                                                                          | 删依赖与 alias                                                             |

**UI**：`ui/src/shared/lib/{process-names,agent-identity}.ts` 四工具条目 → **由 B1 删除**。

### 2.2 测试删改

- Host 16 份：`test/{support.ts:13, external-gemini, external-antigravity, external-files-live, external-file-scope, assets-locks, prebuilt-team-charter:34,198, artifact-control-fixture}` 直接 `artifactLibraryFor` →
  合成「文件发布 owner」夹具，或整份迁到 acceptance（它可依赖真实 Artifact）；`test/package/{dependency-audit:98, artifact-control-ownership}.test.ts` 改为「不得依赖」断言。
- CLI：`test/view/translate.test.ts` artifact 段 → 通用 display/files 段；`test/package/dependency-audit.test.ts:105`。
- Core 8 份：`protocol/{events,work-waiver}.test.ts` 的 artifact 事件、`preview/seam.test.ts`（改名）、注释类
  `entrypoints/agent-assembly/prompt-duplication-discipline/prompt-assembly-e2e/exec/unattended-policy`。
- App 81 份：转录层用例改喂 `files` 块（断言行数/去重/旧版标记/改前改后不变）；资料库页用例随页面迁入 Artifact；
  外壳用例改喂合成文件来源。**这是 C3 最大的工作量来源。**
- 新增 Red：P5 解码器（上限、未知字段丢弃、`replaces` 指向不存在 id 时不改任何行）；P6 跨插件调用只允许 manifest
  已声明依赖、owner 撤销后调用失败而非挂起；P7 来源缺席时命令面板/`@`/监视器不出现空洞。
- Wire：真实 Host + Artifact 发布一份文件 → 转录出现文件块、刷新回放等价、资料库 surface 能检索/预览/附加到输入框；
  external-agent 生成文件 → 经 Artifact control 入库且 supersede 链正确；空 catalog → 外部文件降级为
  `external-file-notice` 既有提示、转录无文件块、App 无资料库入口。

### 2.3 关闭判据验证命令

```bash
rg -n "artifact\.(published|superseded)|ArtifactView|ArtifactPreviewView|artifact_(draft|publish|search|read)|'library\.[a-z-]+'|LibraryRow|artifact-listings|features/library|artifact-not-found|artifact-cleaned|@topos/plugin-artifact|topos-plugin-artifact" \
  packages/topos-{core,host,app,cli,desktop}/{src,gallery} packages/topos-{host,cli}/{package.json,vitest.config.ts}   # 期望 0
# 删包构建：同 §1.4，换成 @topos/plugin-artifact（同时删 host/cli/acceptance 的 workspace 依赖行）
pnpm --filter @topos/plugin-acceptance exec vitest run test/package/artifact-platform-ownership.test.ts test/host/artifact-presentation-wire.test.ts test/host/artifact-library-path-wire.test.ts
pnpm --filter @topos/plugin-artifact test && pnpm --filter @topos/plugin-external-agent test
```

`artifact-platform-ownership.test.ts` 同样要扩成五包 + 领域字节。

### 2.4 UX

- 转录文件块：纯改名 + 换输入，视觉不变 → **以前后截图做等价证据**（图片网格、内嵌预览、改前/改后各一张）。
- 资料库页进 iframe surface：分栏拖拽、浮层（解释/删除确认）、键盘焦点、主题跟随、加载/失败/降级态都会变，
  **必须先出 UX 初稿**；即使组件逐字复用，iframe 边界本身就是交互变化。
- 命令面板/`@`/会话监视器改读通用文件来源：若来源标题与分组由 owner 声明，文案层级会变 → **需初稿**。

## 3. C7 Workflow

### 3.1 精确文件清单

| 位置                                                                                         | 去向                                                                                                                                                                  |
| -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app/src/features/conversation/model/transcript/tool-input.ts:178-179` `workflow_load/start` | 删；改由 P8 通用摘要规格驱动                                                                                                                                          |
| `ui/src/shared/lib/process-names.ts:53-55`、`agent-identity.ts:241-243`                      | **由 B1 删除**（legacy 展示 fallback）；`agent-identity.ts:64 'workflow'` 是图标闭集里的符号名，属通用词汇，保留                                                      |
| `cli/src/commands/config.ts:45` `TOPOS_WORKFLOW`                                             | 环境变量映射表；若 manifest `environmentKey`（workflow `package.json:33`）已能由 CLI 通用读取则删，否则保留并在扫描中显式豁免——**需实现代理核对**这张表是否仍有消费者 |
| `packages/topos-plugin-workflow/package.json:49-88` 三工具 `presentation`                    | 加 `summary` 规格                                                                                                                                                     |

### 3.2 最小原语 P8：工具调用摘要规格（声明式，封进展示回执）

- manifest：`presentation: {kind:'descriptor', version:1, tone, summary?: {from:'input', fields:['name','id']}}`；
  `fields` 1–4 个顶层字符串键，取首个非空字符串，`clamp` 沿用 App 现值。不执行插件代码，App 无需信任 owner。
- 契约：`plugin-contract/src/manifest.ts:27,62` 解析；`plugin-runtime/src/agent-materialization.ts:67-93`
  `descriptorMatches` 把 `summary` 纳入比对；`core/src/protocol/tool-presentation.ts:11-15` `ToolUiPresentation`
  加可选 `summary`（进 `descriptorDigest`，`loop/presentation-materialization.ts:172-183` 自动封存）。
- App：`tool-presentation-consumer.ts:1-26` 合并回执时若带 `summary` 规格，用行上保留的
  `briefInput`（`tool.started` 时截取的顶层短字符串字段，≤200 字/字段，通用）算出 `summary`；
  `tool-input.ts:191-200` `toolSummaryOf` 在规格存在时优先于 `SUMMARIES` 表。
- **时序风险**：live 回执在 `tool.pending` 首帧发出（`core/src/composition/agent.ts:372-381`），此时入参未到；
  反之 `tool.started` 先到时回执晚到。两种顺序都要用例覆盖，否则摘要会随机缺席。
- CLI 已有通用 `BRIEF_KEYS`（`cli/src/view/translate.ts:70-83`，含 `name`），不需改；可选读同一规格。
- 这条原语会被 C2（`memory_*`）、C4（`work_*`）、C5（`subagent_*`）、C6（`blackboard_*`）复用；`work_update`
  这类要查名表的摘要超出声明式能力，由那些切片另议，**C7 不为它们预留半成品**。

### 3.3 测试与关闭判据

- 改：`app/test/integration/workflow-tool-input-wire.test.tsx` → 用合成插件声明 `summary.fields`，断言两种帧序下
  摘要均为 `name`，`name` 缺席回落 `id`，都缺席不出摘要；`core/test/composition/tool-extensions.test.ts`、
  `host/test/capabilities.test.ts` 中 `workflow_*` 若只作样本名，改为中性名。
- 删：`ui/test/shared/lib/workflow-tool-identity.test.ts` → **由 B1 删除**。新增 owner：`plugin-workflow/test/package-manifest.test.ts` 断言三工具 `summary` 规格；acceptance
  `test/host/workflow-presentation-wire.test.ts` 加真实回执带 `summary`、回放等价、owner 撤销后历史仍显示摘要。
- 变异：去掉 `descriptorMatches` 对 `summary` 的比对（自报不一致应被拒）→ 目标用例红。

```bash
rg -n "workflow_(load|start|list)|@topos/plugin-workflow|topos-plugin-workflow" packages/topos-{core,host,app,cli,desktop}/{src,gallery}   # 期望 0
# 删包构建：同 §1.4，换成 @topos/plugin-workflow（acceptance 依赖行一并处理）
pnpm --filter @topos/plugin-acceptance exec vitest run test/package/workflow-platform-ownership.test.ts test/host/workflow-presentation-wire.test.ts
pnpm --filter @topos/plugin-workflow test
```

UX：摘要文字与位置不变 → **以前后截图做等价证据**。

## 4. 与其它切片的冲突

### 4.1 B1（协议 v2）

- **必须先裁定一句话**：B1 删「兼容层」，C1/C3 删「仍在写的原生领域事件类型」。若 B1 顺手删
  `ContextPressureEvent`/`Compaction*Event`/`Artifact*Event`，Context/Artifact 包当场编译失败，B1 被迫连带做
  owner 改写——等于把 C1/C3 的一半并进 B1。反之 B1 不删，C1/C3 在 v2 之上删，不需要再抬版本（同一分支上 v2 尚未发布）。
- B1 负责：`protocol/version.ts` 版本史、`core/test/protocol/increments.test.ts`、integration 夹具重录、
  `@topos/ui` 静态工具表、`ProjectionReceiptV1.compatDigest`（`protocol/projection-materialization.ts:62-80,389`）、CLI `--agent` replay。
- C1/C3 依赖 B1 定下的 `plugin.<pluginKey>.*` 助手；现有插件仍写 `topos.<name>.*`（例：external-agent
  `conversation-messaging.ts:163`），命名统一由 B1 或 D1 定，C1/C3 只调用助手。

### 4.2 C8 External Agent

- Host `external-{output-files,file-versions,file-references,presentation}.ts` 是两片共享的文件。
  `external-agent-host-boundary-next.md:234,291,551-579` 已裁「external-agent 不得静态依赖 artifact、资源发布等 Artifact
  owner slot」。建议：**C3a 先落 P6 + Artifact 三个 control，并把调用半边搬进 external-agent**；C8 只消费，不再碰这几份文件。
  若 C8 先开工，则这部分整体划给 C8，C3a 只交付 Artifact control。

### 4.3 C2/C4/C5/C6

- P1（拦截器 stage）：Memory/Work/Subagent/Artifact 都读 `RUN_INTERCEPTOR_ORDERS`（`plugin-memory/src/register.ts:98,103`、
  `plugin-work/src/runtime.ts:642`、`plugin-subagent/src/runtime.ts:134`、`plugin-artifact/src/register.ts:156`）。
  只迁 Context 会留下半张官方表；**C1 一次性改完五个 owner 的座次声明**（每处 1–3 行），各插件其余迁移不动。
- P2（`presented` replay kind）：`memory`/`work`/`subagent-report`/`member-wakeup` 四个 kind 与
  `session-replay-view.ts:333,356` 的 `topos.memory.context` 特判都是同病，C2/C4/C5/C6 复用 P2。
- P8：见 §3.2。
- 并行诊断已对齐：`hardcut-c2-memory.md:330`、`hardcut-c4-c5-work-subagent.md:143`（G6）均假定 C1 做全量座次改名；
  `hardcut-c8-external-agent.md:286-288` 假定 C3 定义 Artifact library slot——与本文 P1/P6 一致，P6 取代其「slot」措辞。

### 4.4 A1–A3

- `registerRunInterceptor` 唯一插件调用方是 `composition/kernel-plugin-contrib.ts:241-251`，**由 A3 删除**；
  C1 只在 A3 之后收缩 `interceptors.ts`，避免两边同改一个文件。

## 5. 缺失的通用原语（最小设计）

| #                                                                                                                 | 原语                                       | 最小设计                                                                                                                                                                                                                                                                                                                                                     | 使用片                                                                                                                                                                            |
| ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P1                                                                                                                | 拦截器 stage                               | 每个 hook 一组平台 stage（`pre-step`：`history-rewrite` → `history-augment` → `final-constraint`；`tool.post-execute`：`observe-raw` → `transform`；`request`：`observe`）。贡献声明 `{id, hook, stage}`，同 stage 内按 `(pluginId, id)` 稳定排序；未知 stage 拒绝；删除数字 order 与 core origin 特权。`event-interceptor-generation.ts:176-237` 改读 stage | C1（+全部 owner 一次改）                                                                                                                                                          |
| P2                                                                                                                | `presented` ReplayEntry kind               | `{kind:'presented', owner, eventType, extType?, title, summary?, state?, tone?, fields?: DisplayField[], body?: string}`；字段白名单进 `replay-entry-validation.ts`；App 一处通用渲染，`body` 走现有正文展开                                                                                                                                                 | C1、C2、C4、C5、C6                                                                                                                                                                |
| P3                                                                                                                | composer addon 的「工具条触发 + 浮层」布局 | manifest surface `layout:'popover'`：App 在工具条渲染通用触发钮（manifest `icon/title` + surface 经 bridge 推送的 `badge:{text?, ratio?}`），点击在 App 浮层内开 iframe；`PluginSurfaceHost.tsx` 现在只支持固定 iframe（:502），bridge 只有 `plugin.call/catalog.read/surface.open`（:247,296,408），需加 `surface.badge` 一条                               | C1                                                                                                                                                                                |
| P4                                                                                                                | CLI 通用 `display` 渲染                    | `translate.ts:41-64 unknownEventView` 在回执分支后加：有 `display` 则出 `note`（`title · summary · state`，`tone:'warn'` → `level:'warn'`），否则用 `message`，再否则保持现「不认识的事件」                                                                                                                                                                  | C1、C3                                                                                                                                                                            |
| P5                                                                                                                | `files` display block + 按键 upsert        | `DisplayBlock` 加 `{kind:'files', files:[{id, name, bytes?, mediaType?, locator?, thumbnail?, status?:'current'                                                                                                                                                                                                                                              | 'superseded', replaces?}]}`；`ExtensionDisplay`加`key?`，同 `(owner,key)`后到者替换前者（取代`artifact.superseded` 的跨行改写）。App 解码器（`shared/lib/presentation.ts`）加上限 | C3b（External Agent 文件也可用） |
| P6                                                                                                                | 插件间 control 调用                        | 运行时给插件 `plugins.call(targetId, method, params)`，只允许 manifest `dependencies`/`optionalDependencies` 已声明的目标，按调用方 generation 绑定、目标撤销即拒绝；复用既有 control 贡献与 `dataScope`，不新造 service 种类                                                                                                                                | C3a、C8                                                                                                                                                                           |
| P7                                                                                                                | 通用文件来源                               | manifest `declares.fileSources:[{id,title}]` + 对应 control 返回 `{id,name,bytes?,mediaType?,sessionId?,updatedAt,open:{surfaceId,params}}`；App 命令面板/`@`/会话监视器只读这一种 DTO                                                                                                                                                                       | C3c                                                                                                                                                                               |
| P8                                                                                                                | 工具摘要规格                               | 见 §3.2                                                                                                                                                                                                                                                                                                                                                      | C7（+C2/C4/C5/C6）                                                                                                                                                                |
| P1、P3、P5、P6、P7 都是公共契约，按仓规须在本 change 的 `design.md` 先写裁决再实现（P3、P5、P7 还连带 UX 初稿）。 |

## 6. 风险

1. **内联 `modelProjection` 还没有真实 owner 用过**（插件 `src` 中 `modelProjection:` 零命中，只有
   `core/test/session/projection-materialization-wire.test.ts` 覆盖）。Context 是第一个；压缩错了模型会看到截断的
   历史，必须有 Context 的 `memory-across-compaction`/`work-across-compaction`/`compaction-cache-rebase` 三份用例在新格式下全绿。
2. 改用扩展信封后 `maskBoundaryOf` 依赖 projection index 正确识别内联 `replace`；fork-rebase 删特判后若 index 漏掉
   一种来源，fork 出的子会话会遮错边界——Red #1 专门守这一条。
3. composer popover 进 iframe 后，用量读取是主线程上的 `context.usage`，surface 若按 `pulse` 每帧调用会回退成
   「每帧读整份日志」；去抖判据（`ComposerDock.tsx:93-111`）要随迁并保留性能用例。
4. 资料库页 iframe 化后 Monaco/pptx 预览要由 Artifact surface bundle 携带或回调 App 浮层；前者包体变大，后者要 P3 类
   bridge 方法（`host.preview.open`、`host.composer.attach`）——这又是两条公共契约，C3c 的范围随之膨胀。
5. C3 Host 测试 16 份大量直接用 `artifactLibraryFor` 造数据；全部换成合成夹具或迁 acceptance，容易出现「测试改绿、真链路无人覆盖」，
   每迁一份须有 acceptance Wire 对应。

## 7. Token 预估修正

| 片                                                                                | tasks §10 原估 | 修正                                                                                                                                                                 | 理由                                                                                       |
| --------------------------------------------------------------------------------- | -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| C1                                                                                | 1–2 亿         | **2.5–4 亿**                                                                                                                                                         | 多出 P1（五个 owner 一次改）、P2、P3（含 UX 初稿）、P4，以及事件改写 + 13 份 core 测试重写 |
| C3                                                                                | 2–3.5 亿       | **7–12 亿**，拆三片：C3a Core/Host/CLI/external-agent + P4/P6（2–3.5）、C3b 转录文件块 + P5（1.5–2.5）、C3c 资料库 surface + P7 + 外壳接线 + 81 份 App 测试（3.5–6） | App 60 生产文件/81 测试文件、资料库 3734 行、两条以上新公共契约                            |
| C7                                                                                | 0.3–0.6 亿     | **0.5–0.9 亿**                                                                                                                                                       | P8 要改 contract/runtime/core/App 四处并覆盖两种帧序                                       |
| 建议顺序：C7 → C1 → C3a → C3b → C3c（C7、C1 产出的 P8/P1/P2/P4 被后续各片复用）。 |
