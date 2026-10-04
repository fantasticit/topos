# 未完成业务插件与 provider 边界诊断

> 快照：`feat/unified-plugin-boundary`（PR #234），2026-10-03。
>
> 本文只记录诊断与可执行迁移顺序，不修改 `tasks.md`，也不把历史 ledger 的状态当作当前源码事实。

## 结论

- 本轨核对的 18 个包中，**10 个业务插件仍未闭合，8 个 provider 已闭合**。也就是说，未完成数是 `10/18`；若只问 provider，未完成数是 `0/8`。
- 十个未闭合业务插件为：`work`、`subagent`、`team`、`workflow`、`memory`、`context`、`artifact`、`mcp`、`desktop-pet`、`external-agent`。这与 ledger 的“待迁出”集合相同，但 **MCP 的残留规模已显著小于 ledger 的 0/42/10/8/1**：其运行时、控制面、CLI、surface 与连接器插槽均已进入插件，当前主要剩平台字节、通用 UI 中的展示影子和少量测试夹具。
- 八个 provider 的包清单、运行入口、目标槽注册与所有者测试均存在；五个平台包及四个公共 API 包没有它们的包名、provider id、依赖或 alias。分发策略唯一地在 `distribution/topos-plugin-bundles.json` 列出它们，符合设计允许的例外。
- 仍有一项横切缺口：`platform-plugin-ownership.test.ts` 的迁移集合是手写名单，尚未从分发策略与插件 manifest 派生覆盖这十个业务插件和八个 provider。provider 的当前“零残留”因此是扫描事实，不是防回流的永久门禁。

本次新鲜验证中，八个 provider 共 **36 个测试文件、107 条测试全部通过**；对平台五包、四个公共 API 包与共享 UI 的 provider 包名/id 扫描为 0。Feishu 首轮因 worktree 的本地依赖链接缺失出现 6 个模块解析失败套件，补回同仓包与本机已有 SDK 缓存链接后，16 个文件、57 条测试全部通过；该过程没有下载依赖或修改源码/lockfile。

## 判定口径与扫描结果

闭合必须同时满足以下五项，不能把“已有插件包”或“测试通过”误判成完成：

1. 所有贡献经 manifest 与标准 registrar 注册；依赖经 manifest 依赖图或 owner slot 表达。
2. `core`、`host`、`app`、`cli`、`desktop` 不直接 import、枚举、路由或展示具体插件；四个公共 API 包也不含具体插件 DTO。
3. 平台 `package.json`、Vitest/Vite alias、测试夹具和注释不再保存该插件的领域字节。
4. 真实组合根纵切证明启用、停用、缺失、冲突与撤销；不能只测插件入口的 `register` 调用。
5. 旧实现与影子 DTO 已物理删除，领域标识整树扫描归零；仅 `distribution/topos-plugin-bundles.json` 可列举随包分发项。

下表的 `C/H/A/L/D/API` 是对平台五包与四个公共 API 包整棵文本树的命中计数；排除了 `dist`、`coverage`、`node_modules`。它用于估算清理面，不代表每一处都是 production import。`API` 合并 `plugin-contract`、`plugin-runtime`、`plugin-node-api`、`plugin-ui-api` 与共享 `topos-ui`，括号内给出所在包。

| 插件                           |                          C/H/A/L/D/API | 当前已经归插件所有                                                                                                                      | 阻止关闭的实际缺口                                                                                                                                                                                                                                                                | 最终删除证据                                                                                                                                                                            |
| ------------------------------ | -------------------------------------: | --------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@topos/plugin-work`           |             24/24/16/17/0/2（runtime） | 工具、提示词、事件、拦截器、`work.executors` provided slot                                                                              | core 仍导出工作协议与扩展类型；Host 仍有 `work-executors.ts`、`work-ownership.ts`、`work-runtime.ts` 与直接注入；CLI 仍在 `runtime-plugin-wiring.ts`、`external-wiring.ts`、`asset.ts` 组合；依赖插件没有消费 executor slot                                                       | 平台依赖/alias/import 为零；core 冻结事件只留无插件命名的兼容投影；真实目录激活后执行工作项，停用时不出现工具/执行体；旧 Host 执行注册表物理删除                                        |
| `@topos/plugin-subagent`       |                   14/12/20/8/0/1（ui） | 三工具、提示词、报告事件、agent interceptor                                                                                             | manifest 声明依赖 work，却没有 consumed slot；Host 仍拥有 dispatch executor、session log 识别；App 直接 import `session-id` 并拥有 transcript；CLI/Host 依赖和 alias 未删；core 仍有 `protocol/subagent.ts`                                                                       | work slot 接线后可从真实 catalog 派发并回收；停用不注册执行者；App 只消费通用事件/surface；平台与共享 UI 零领域字节                                                                     |
| `@topos/plugin-team`           |     17/39/46/10/0/7（runtime 2、ui 5） | 工具、三段提示词、事件、interceptor、八 controls、独立 route surface                                                                    | manifest 依赖 work/可选 subagent，但没有 consumed slot；Host 仍拥有团队来源、成员池、委派、work ownership 与 runtime；App 仍有黑板/活动/目录 DTO 和显式 `pluginId`；CLI 仍有 `expert-team.ts`；共享 UI 注释/DTO 认识 team/external-agent                                          | 真实 surface/control/成员执行纵切走 catalog；成员工作经 work slot；旧 `run-wiring-team.ts`、`team-source.ts` 及 App 黑板投影物理删除或变成插件 surface 内部；平台/public API 扫描归零   |
| `@topos/plugin-workflow`       |                           4/8/4/12/0/0 | 模板解析、三工具、提示词                                                                                                                | 插件入口注释明确仍由组合根注入 config/workStore；无 consumed slot；Host/CLI 仍创建 Node source 并静态装配；core/CLI 仍导出或转发 workflow 资产                                                                                                                                    | 插件从 work slot 获得写入能力，真实 catalog 启动流程并创建工作树；删除 Host/CLI source factory 与 alias；停用/缺依赖均明确降级                                                          |
| `@topos/plugin-memory`         |                         16/15/7/10/1/0 | 四工具、提示词、事件、两拦截器、两模型槽、旧绑定迁移                                                                                    | Host 仍有 `memory-rpc.ts`、`memory-persistence.ts`、`memory-work.ts`；CLI 仍创建 file coordinator 并读取模型槽；core session/工具导出仍认识 memory；App 仍有 gallery/能力夹具；平台依赖/alias 未删                                                                                | 写入、检索、整理与持久化都由真实插件运行；组合根只给通用 docs/model；旧 Host RPC/协调器与 CLI wiring 物理删除；模型槽迁移只在 owner 包                                                  |
| `@topos/plugin-context`        |                           27/7/1/5/0/0 | `blob_read`、提示词、compaction 事件、spill/compaction/pressure 拦截器                                                                  | manifest 的 capability dependency 指向 work，但 `requires` 和 consumed slot 为空；Host 仍有 `context-config.ts`、`context-usage-rpc.ts`；core 仍有 context 配置、压力、spill/session DTO；CLI 静态装配                                                                            | 真实大结果 spill→blob_read、压缩与压力提醒纵切从 catalog 生效；停用有明确降级；平台只保留通用上下文预算协议，旧配置/RPC 删除                                                            |
| `@topos/plugin-artifact`       |                         17/28/4/10/0/0 | 四工具、提示词、output collector                                                                                                        | Host 仍拥有 library control/RPC/thumbnail 与大量 external-file 桥；CLI 仍有 artifact 命令、格式化与落盘根；App 仍有 library preview 影子；core 导出 artifact 工具/preview 语义；manifest 还没有 controls/surface/CLI command                                                      | 资料库 control/surface、CLI command、缩略图/版本/搜索纵切全部由 owner 激活；删除 `library-*`、`artifact*.ts` 与影子 DTO；平台扫描归零                                                   |
| `@topos/plugin-mcp`            |            0/1/1/1/1/0（仅包名硬引用） | 1.1 manifest、12 controls、2 surfaces、CLI command、run、connector provided slot；Host acceptance 已证明真实 control 与合成 provider 槽 | Host 测试用真实 MCP id 当通用 run 夹具；App gallery 硬编码能力行；CLI 测试、desktop 打包测试仍点名包；`migrateCliMcpApprovals` 是未调用的领域命名影子；共享 UI `process-names.ts` 仍解析 `mcp__` 并生成展示文案；core 还有旧 MCP 配置/注释字节                                    | 用合成 id 替换平台通用夹具；打包测试从分发清单派生；工具展示由插件 presentation/surface 提供；删除死迁移函数；五平台/API 对 package/id/专属展示扫描归零，同时保留真正通用的输入请求协议 |
| `@topos/plugin-desktop-pet`    | 0/5/37/0/2/0（包名）；领域字节远多于此 | 安装工具、三 controls、runtime run、settings/composer surfaces、资源解析                                                                | Host 仍有旧 `desktop.pet.list` RPC；App 仍直接渲染宠物、保存 localStorage、同步偏好、驱动独立窗口并 import `browser`；Tauri 仍硬编码窗口、十余 command、状态和 pointer 线程；manifest 没有 native/companion 声明能力                                                              | 先建立通用 companion/native-window 能力，再由插件贡献；停用可关闭窗口并撤销命令；删除 App `DesktopPet*`/pet director/旧偏好与 Host RPC，Tauri 不含 `desktop_pet`/`desktop-pet` 专名     |
| `@topos/plugin-external-agent` |                    0/70/5/28/1/2（ui） | 六工具、提示词、两事件、interceptor、mention input transform；核心/Node 实现多数已在包内                                                | Host 仍拥有队列、RPC、会话、运行时、恢复、presentation/file 桥与成员委派；CLI 仍有整套命令/runtime/session/replay；App 仍有授权/日志/运行时影子 DTO；共享 UI `surface.ts` 认识 external-agent；manifest 没有 controls、CLI command、run/background、surface 或 work consumed slot | 先完成 work executor slot 与通用长进程监管能力；真实 catalog 覆盖派发、续话、等待、取消、恢复、文件交付与撤销；删除 Host/CLI `external-*`、App feature 影子和平台依赖/alias             |

### 关于 MCP 计数

ledger 的 42/10/8/1 是迁移前盘点，不能继续拿来排工作量。当前精确包名只剩四个文件：Host 的通用 run 测试夹具、App gallery 能力夹具、CLI prompt 测试注释、desktop sidecar 依赖闭包测试。MCP 仍不能标“关闭”，原因不是运行时还在 Host，而是边界标准同时禁止领域展示影子、死兼容函数与平台测试列举具体插件。

### 八个 provider

| provider                    | 目标槽与 owner 证据                                                                                              | 平台/API 反向依赖 | 判定与仍需保留的门禁                                                            |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------- | ----------------: | ------------------------------------------------------------------------------- |
| `connector-canva`           | manifest + `plugin.ts` 消费 `@topos/plugin-mcp.connectors`；入口测试钉住槽；provider 测试覆盖默认停用与实例隔离  |                 0 | 已闭合；保留 owner 行为测试，并纳入 manifest 派生零侵入门禁                     |
| `connector-feishu`          | 同时消费 MCP 与 assistant-channel 两槽；入口测试钉住顺序；认证、队列、transport、安装与二维码 Wire 均在 owner 包 |                 0 | 已闭合；这是双槽 provider，任何一槽变异都必须使入口/Wire 用例失败               |
| `connector-github`          | 消费 MCP 槽；provider 测试覆盖 bearer 配置和凭据校验                                                             |                 0 | 已闭合；Host 不得恢复内置 connector 清单                                        |
| `connector-netease-mail`    | 消费 MCP 槽；owner 包拥有 IMAP/SMTP 与凭据校验测试                                                               |                 0 | 已闭合；邮件 DTO/域名/安装逻辑不得进入平台                                      |
| `connector-notion`          | 消费 MCP 槽；provider 测试覆盖默认停用与实例隔离                                                                 |                 0 | 已闭合；Host alias/依赖不得回流                                                 |
| `connector-tencent-meeting` | 消费 MCP 槽；安装、命令、进程、release、setup 测试均在 owner 包                                                  |                 0 | 已闭合；虽无单独 `provider.test.ts`，行为覆盖在专用测试中，不能据文件名误判缺测 |
| `assistant-channel-wecom`   | 消费 `@topos/plugin-assistant-channels.connectors`；入口与 adapter 测试在 owner 包                               |                 0 | 已闭合；图标/SDK 分支不得回到 Host/App                                          |
| `assistant-channel-weixin`  | 消费 assistant-channel 槽；入口及 adapter/auth/http/media 测试在 owner 包                                        |                 0 | 已闭合；媒体能力继续由 provider/owner 合成测试，不在平台写特例                  |

这八个包都使用 `toposPlugin`，没有退回旧 `toposKernel`。平台中仍出现的 `toposKernel` 是冻结的旧内核插件机制及其通用夹具，不是 provider 残留。

## 依赖拓扑

```text
                          @topos/plugin-work
                         /    |      |     \
                subagent    team  workflow  context
                    |        ^       ^
                    +--------+-------+        （subagent 对后二者为可选）
                         \
                          external-agent

@topos/plugin-mcp ── provided slot ──┬─ canva
                                     ├─ github
                                     ├─ netease-mail
                                     ├─ notion
                                     ├─ tencent-meeting
                                     └─ feishu ──┐
                                                  ├─ assistant-channel slot owner
assistant-channel-wecom ──────────────────────────┤  @topos/plugin-assistant-channels
assistant-channel-weixin ─────────────────────────┘

memory ────── 独立（只需通用 docs/model/事件能力）
artifact ──── 独立（但 external-agent 消费其通用交付能力，不应直接 import）
desktop-pet ─ 独立（需要先补通用 companion/native-window 接缝）
```

源码事实与目标图之间有两处必须先纠正：

- `subagent`、`team`、`workflow`、`context`、`external-agent` 的 package dependency 已指向 work，但 manifest 没有消费 `work.executors`；当前真实组合仍由 Host/CLI 静态 import 完成。
- `team → subagent` 与 `workflow → subagent` 是可选能力，不应被实现成启动期硬 requires；provider 同理只消费 owner slot，平台不认识任何具体 provider。

## 推荐批次

### P0：先泛化边界门禁，再迁 Work 地基

这是最高优先级，且应由单一实现轨占用 core/host/acceptance 热点。

- **Red**：把 `platform-plugin-ownership.test.ts` 改为从分发策略与 manifest 派生已关闭 owner，并先加入 work 的期望；新增真实 catalog 的 work executor 纵切，证明 enabled 执行、disabled/缺失不执行、重复 provider 冲突可诊断。
- **Green**：让 work 插件完整拥有 store、执行注册、后台结算和投影；通过 provided/consumed slot 给依赖插件能力；core 仅保留版本冻结所需的不透明事件逃生舱。
- **Refactor**：删 Host `work-executors.ts`、`work-ownership.ts`、`work-runtime.ts` 及 CLI 静态 wiring；删平台 package 依赖与 test alias；把通用 work-like DTO 移到真正公共、无领域命名的 API，若没有第二消费者则留 owner 包。
- **Wire**：从 Host 与 CLI 两个真实组合根加载目录，创建→分派→恢复→结算同一工作树；停用插件后工具、执行体、事件投影同时消失。
- **变异**：把 slot id 改错、把 disabled 判定反转、删除执行体撤销、把投影包装文本改回平台拼接；每次记录精确红灯数并逐字节恢复。
- **验证**：
  `pnpm --filter @topos/plugin-work test && pnpm --filter @topos/plugin-runtime test && pnpm --filter @topos/plugin-acceptance test && pnpm --filter @topos/core test && pnpm --filter @topos/host test && pnpm --filter @topos/cli test`

### P1：迁 Work 的四个直接消费者

Work 关闭后再开；可拆为 `subagent`、`team`、`workflow`、`context` 四个独占实现轨，但 `team` 与 `workflow` 的最终 Wire 要等 subagent 的可选槽契约稳定。App activity/transcript 是 team/subagent 的共同冲突热点，不能两轨同时改同一文件。

- **Red**：每包先把 consumed slot 写入 manifest/entry 的入口测试；再分别增加真实目录纵切：subagent 派发/等待/失败预算，team 成员与黑板，workflow 实例化工作树，context spill/压缩/压力提醒；全部覆盖停用与缺可选依赖。
- **Green**：将 Host/CLI 注入改为 owner 从 extension slot/materialization context 取能力；将 App transcript/board 迁入隔离 surface 或通用事件 projection，不再 import owner 包。
- **Refactor**：物理删除 `run-wiring-team.ts`、`team-source.ts`、静态 workflow source、Host session id 解析与 App 影子 DTO；删除依赖/alias；保留冻结事件时只留版本化、不透明兼容层。
- **Wire**：两个组合根各跑真实 catalog；验证 subagent 缺失时 team/workflow 仍可工作且只降级相应执行者；context 停用时大结果明确失败/降级，不静默丢数据。
- **变异**：逐包改错 work slot id、强制可选 subagent 为 required、取消 stop/release、让 context 投影凭空拼接文本；确认对应纵切精确变红并恢复。
- **验证**：
  `pnpm --filter @topos/plugin-subagent test && pnpm --filter @topos/plugin-team test && pnpm --filter @topos/plugin-workflow test && pnpm --filter @topos/plugin-context test && pnpm --filter @topos/plugin-acceptance test && pnpm --filter @topos/host test && pnpm --filter @topos/app test && pnpm --filter @topos/cli test`

### P2：关闭 MCP 尾项，并把八个 provider 纳入永久门禁

这是第三优先级，规模小、与 P1 基本可并行，适合作为独立短轨。

- **Red**：门禁从 manifest/分发策略派生 MCP 与八 provider 的全部 owner 标识；增加 provider 包入口与真实 catalog materialization 的纵切，Feishu 同时验证双槽；先让 App gallery、通用 UI 展示影子、CLI 死函数与硬编码打包测试报红。
- **Green**：通用测试使用合成插件 id；desktop 从分发策略派生依赖闭包；把 `mcp__` 展示解析移入 MCP owner 的 presentation/surface；删除未调用的 `migrateCliMcpApprovals` 或将仍需的旧数据迁移归 owner migration。
- **Refactor**：core 只保留标准输入请求/不透明工具名语义，不保留 MCP 配置命名；provider 的 SDK、图标、安装与认证只留 owner 包。
- **Wire**：真实目录同时激活 MCP 和至少一个合成/真实测试 provider，control 能列出 connector；移除 provider 后目录即时撤销；assistant-channel 对 provider 做同样 slot 物化验证。
- **变异**：改错 MCP slot、Feishu 第二槽和 provider release；每次入口或 catalog Wire 必须变红，再逐字节恢复。
- **验证**：
  `pnpm --filter @topos/plugin-mcp test && pnpm --filter @topos/connector-canva test && pnpm --filter @topos/connector-feishu test && pnpm --filter @topos/connector-github test && pnpm --filter @topos/connector-netease-mail test && pnpm --filter @topos/connector-notion test && pnpm --filter @topos/connector-tencent-meeting test && pnpm --filter @topos/assistant-channel-wecom test && pnpm --filter @topos/assistant-channel-weixin test && pnpm --filter @topos/plugin-acceptance test`

### P3：Memory 与 Artifact 两条独立纵切

两者互不依赖，可并行；Artifact 与 External Agent 有大量 Host 文件交集，因此必须先于 P5 关闭或由同一轨串行处理。

- **Red**：Memory 覆盖真实 docs/model slot、写搜改删、organizer、迁移与停用；Artifact 覆盖 draft→publish→library surface/control→CLI→thumbnail/version，均从真实 catalog 启动。
- **Green**：持久化协调器、RPC/control、CLI command、surface 和模型槽读取归 owner；组合根只供通用 docs/blobs/model/preview 接缝。
- **Refactor**：删除 Host `memory-*`、`library-*`，CLI `artifact*` 与平台影子 DTO/依赖/alias。
- **Wire**：Host 与 CLI 各跑真实插件；Artifact 再由 External Agent 合成交付消费者验证公共交付能力，而不是恢复互相 import。
- **变异**：取消原子写/锁、改错模型槽、绕过 publish 版本事件、使停用仍暴露 control；对应行为测试必须红并恢复。
- **验证**：
  `pnpm --filter @topos/plugin-memory test && pnpm --filter @topos/plugin-artifact test && pnpm --filter @topos/plugin-acceptance test && pnpm --filter @topos/host test && pnpm --filter @topos/app test && pnpm --filter @topos/cli test`

### P4：Desktop Pet 与通用原生 companion 能力

这是 UI/native 高风险轨，必须先按 UX 规则补事前设计与三帧/减少动态效果稿；不能直接把 Tauri command 名换个位置冒充迁移。

- **Red**：先定义通用、无 pet 字节的 companion window/native action 契约及停用撤销测试；插件 surface 覆盖 settings/composer/standalone 三态与宿主重启恢复。
- **Green**：宠物渲染、偏好、资源、动作导演、窗口配置和 hit-region 策略归插件；Tauri 只实现通用窗口/指针能力。
- **Refactor**：删除 App pet feature、旧 localStorage/RPC 与 Tauri `desktop_pet*` 特例，插件禁用后不残留窗口或监听器。
- **Wire**：真实 desktop catalog 的安装→选择→显示→独立窗口→停用关闭；macOS 原生测试使用仓库注明的 `SDKROOT=/Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk`。
- **变异**：改错 surface slot、漏 release listener、反转 disabled、跳过窗口关闭；纵切必须红并恢复。
- **验证**：
  `pnpm --filter @topos/plugin-desktop-pet test && pnpm --filter @topos/app test && pnpm --filter topos-desktop test && pnpm run pet:check`

### P5：External Agent 最后收口

它是剩余最大切片，依赖 P0 的 work slot 与 P3 的通用产物交付；不要与 Artifact 轨并行修改 Host external-file/presentation 文件。

- **Red**：manifest 先声明 CLI command、run/background、controls/surface 与 work consumed slot；真实目录纵切覆盖派发、续话、等待、取消、恢复、幂等、文件交付、成员委派、停用撤销。
- **Green**：队列、会话、恢复、Node backend、CLI parser/command、展示 DTO 全归 owner；Host 只给通用长进程监管与文件能力。
- **Refactor**：删除 Host/CLI `external-*`、App external feature 影子、共享 UI 专属 DTO、平台依赖/alias；冻结事件通过版本逃生舱读取，不把 owner 类型重新导回 core。
- **Wire**：Host 和 CLI 分别用真实 catalog 跑一次持续会话；团队成员委派通过通用 work executor；停用时取消后台服务并保留可重放事实。
- **变异**：改错 work slot、取消 generation/release 检查、绕过幂等、停止时不清进程、恢复时跳过日志；相应用例精确变红并恢复。
- **验证**：
  `pnpm --filter @topos/plugin-external-agent test && pnpm --filter @topos/plugin-work test && pnpm --filter @topos/plugin-artifact test && pnpm --filter @topos/plugin-acceptance test && pnpm --filter @topos/host test && pnpm --filter @topos/app test && pnpm --filter @topos/cli test`

每批在局部验证之后都必须再跑：

```sh
pnpm typecheck
pnpm test
pnpm lint
pnpm check:no-placeholder
pnpm verify
```

## 冲突热点与可并行范围

| 热点                                                                              | 会冲突的批次                 | 处置                                                                             |
| --------------------------------------------------------------------------------- | ---------------------------- | -------------------------------------------------------------------------------- |
| `packages/topos-plugin-acceptance/test/package/platform-plugin-ownership.test.ts` | 所有批次                     | 由 P0 先泛化；之后各轨只通过 manifest/分发策略自动进入，不再手工改名单           |
| `topos-host/src/run-wiring.ts`、`run-agent-extensions.ts`、`work-executors.ts`    | P0、P1、P5                   | 严格串行：Work → subagent/team/workflow/context → external-agent                 |
| App transcript/activity/board                                                     | subagent 与 team             | 共享一条实现轨，或先抽通用 event projection 后再并行                             |
| Host `external-file-*`、`external-presentation*`、CLI runtime capabilities        | Artifact 与 External Agent   | Artifact 先关闭，External Agent 后消费通用能力                                   |
| `topos-ui/src/shared/lib/process-names.ts`、`topos-ui/src/surface.ts`             | MCP、team、external-agent    | 可按文件分轨；同一文件不可并行，最终必须只留通用展示协议                         |
| Tauri `lib.rs`、invoke allowlist、App bootstrap/preferences                       | Desktop Pet 与任何桌面壳改动 | 独占工作树；先定通用 native 契约和 UX 设计                                       |
| provider owner 包                                                                 | P2 内八个 provider           | 八包彼此可并行；Feishu 同时跨 MCP/assistant-channel 两 owner，最后单独做双槽集成 |

安全并行组合：P2 可与 P1 并行；P3 的 Memory 可与 Artifact 并行；P4 可在不碰 App 公共 bootstrap/preferences 的阶段与 P3 并行。P0、P1 的共享 wiring 以及 P3 Artifact 与 P5 External Agent 不应并行。

## 零上下文实现代理的关闭清单

实现代理只有在以下证据同时存在时才可把某行从“待迁出”改为“关闭”：

1. owner manifest、入口和真实组合根纵切都已通过；不是只有单元测试。
2. 对 slot id、disabled 判定、release/撤销至少各做一次手工变异，记录红灯数并逐字节恢复。
3. 以下扫描对该 owner 返回空；分发清单是唯一允许的具体包名来源：

   ```sh
   rg -n '@topos/(plugin-(work|subagent|team|workflow|memory|context|artifact|mcp|desktop-pet|external-agent)|connector-(canva|feishu|github|netease-mail|notion|tencent-meeting)|assistant-channel-(wecom|weixin))' \
     packages/topos-{core,host,app,cli,desktop,plugin-contract,plugin-runtime,plugin-node-api,plugin-ui-api,ui} \
     --glob '!**/dist/**' --glob '!**/coverage/**' --glob '!**/node_modules/**'
   ```

4. 平台 `package.json` 与 Vitest/Vite config 不再有 owner dependency/alias；旧 Host/App/CLI/Desktop 文件已物理删除，不是留下转发壳。
5. `git diff --check`、局部包验证与全仓五条门禁都有本次新鲜的零失败输出。
