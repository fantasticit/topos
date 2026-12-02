# 热修 2：伙伴对话直达与静默失败实施回执

2026-11-27。本会话第一步已执行 `node ./node_modules/@fantasticit/sumi/dist/bin.js boundary confirm openspec/changes/topos-desktop-ux-v6/design.md`。没有提交、推送、增加依赖或修改 lockfile。

## 范围与结果

- 场景 001 的侧栏入口、002 的会话视图，以及 R11b 的伙伴管理与设置：卡片通过贡献方的主会话准备请求直接进入平台会话，不再经过管理列表；管理列表从分区更多菜单进入。列表行同样直达会话，设置按钮打开档案抽屉，关闭仍检查未保存、输入法及待写入状态。
- 导航使用 R11a 的 `handleBrowseHistory` 统一入口与既有导航历史控制器。权威解析成功后保存完整会话身份与隐藏属性，再恢复位置；打开失败在原入口显示错误和重试。列表页重试重新执行目标准备与打开，而不是只刷新列表。
- `session.resolve` 不从任务列表查找目标。整个 RPC（包括等待插件激活）最多等待 10 秒，返回 `SESSION_RESOLVE_TIMEOUT`；底层读取失败返回 `SESSION_RESOLVE_FAILED`；不存在目标保留 `NOT_FOUND`。前端另有 12 秒传输等待上限，超时后的响应不再触发导航。
- 任务列表刷新不会撤销已经解析的隐藏会话；普通任务仍走原有列表更新与删除语义。顶栏及转录沿现有会话身份契约取得头像和名称，平台不识别具体贡献方。
- 首次问候以档案数据写入真实 `assistant.message`；没有用户或助手消息时才写，配置元数据不再误判为已有对话。初始化串行去重，不提交模型任务。静态消息进入历史前缀，首次打开和内存表重建后均可在前端转录中看到。
- 默认伙伴重置后保持档案身份，切换新的主会话并写入一次问候；旧会话日志保留，不删除既有对话内容。重复打开不再追加问候。

## 根因与证据边界

1. 原侧栏组件把所有行都交给插件路由，即使行已有公开会话标识，也会先进入伙伴管理页。
2. 原 `conversation.open` 虽调用了 `session.resolve`，却忽略返回的身份数据；宿主任务列表又不包含隐藏会话。前端列表刷新及存在性判断因而与可打开性混在一起。已用“隐藏会话打开后刷新空任务列表”红测复现。
3. `selectSummon` 先写入扩展元数据，旧初始化以“日志条数为零”判断首次问候，因此没有写入助手消息。宿主和真实 RPC 验收均先复现了零条问候。
4. 仅修写入仍不足以显示：新建内存会话默认不回放日志，静态问候没有运行帧。新增前端转录断言再次按预期失败，补齐历史前缀后通过。
5. 本地真实控制入口中的 `session.resolve` 原先能够返回，未复现指挥现场的无限等待；不宣称已经定位现场挂起的唯一根因。本轮对激活等待、存储异常和无应答传输增加了可区分的有界失败验证。

## 公共接口与接线

- `PluginSidebarItem` 新增可选 `openSession: { method, input }`。方法仅向该侧栏贡献方自身发起 `plugin.call`，返回真实 `{ sessionId }` 后再由平台解析；没有具体插件分支。旧贡献不提供此字段时保留既有行为。
- `SidebarSectionsProvider` 新增可选异步 `onOpenSession`，由主窗口传入统一导航；共享会话请求等待导航完成后再返回 accepted。
- 没有新增 RPC 名称、第三方依赖或持久化文件格式。默认伙伴重置返回的 `canonicalSessionId` 会变化，档案 id 与旧日志不变。
- `control/rules/core-modules.json` 仅登记新增解析核心路径及对应受影响用例，没有放宽门禁。验收包补齐应用源码别名及已有 Vite 类型声明，以真实导航和转录 reducer 验证跨包接线。

## 验证

以下均在本工作区执行，仅选受影响用例，不运行全仓测试：

| 命令                                                                                                                                                                                                                                                                                                                                       | 结果                                                       |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------- |
| `pnpm --filter @topos/app exec vitest run test/app/shell/use-navigation-history.test.tsx test/app/routing/session-open.test.ts test/app/composition/hidden-session-open.test.ts test/app/composition/resolve-conversation.test.ts test/app/composition/sidebar-sections.test.tsx test/app/composition/guarded-workspace-commands.test.tsx` | 6 文件、17 条通过                                          |
| `pnpm --filter @topos/host exec vitest run test/session-resolve.test.ts test/session-initialization.test.ts`                                                                                                                                                                                                                               | 2 文件、7 条通过                                           |
| `pnpm --filter @topos/plugin-companions exec vitest run test/surface/conversation.test.tsx test/session-identity.test.ts test/control.test.ts`                                                                                                                                                                                             | 3 文件、18 条通过；既有 antd/jsdom 高度 NaN 告警不导致失败 |
| `pnpm --filter @topos/plugin-contract exec vitest run test/sidebar-section.test.ts`                                                                                                                                                                                                                                                        | 1 文件、6 条通过                                           |
| `pnpm --filter @topos/plugin-acceptance exec vitest run test/host/companions-session-wire.test.ts test/package/plugin-no-platform-path.test.ts test/package/plugin-no-platform-layout.test.ts test/package/platform-plugin-ownership.test.ts test/package/platform-neutral-vocabulary.test.ts`                                             | 5 文件、42 条通过                                          |
| 上述五包分别执行 `pnpm --filter <包名> typecheck` 与 `lint`                                                                                                                                                                                                                                                                                | 均通过                                                     |
| `git diff --check`                                                                                                                                                                                                                                                                                                                         | 通过                                                       |

验收包真实创建运行时插件、工作区及存储，通过 JSON-RPC `dispatchControl` 执行主对话准备与解析，经真实应用导航 hook/reducer 进入 transcript，再通过宿主历史回放、前端信封解析与转录 reducer 断言首条问候；同时验证不调用 `host.submit`、反复打开、空列表刷新、内存会话表重建、重置及旧消息保留。没有启动网络监听，不能替代桌面到 sidecar 的网络联调。

手工变异：禁用问候写入使宿主 2 条用例失败；去掉静态日志历史前缀使验收包 1 条失败；移除隐藏会话保留使应用 1 条失败。三次均用原始字节备份还原并校验 SHA-256，随后正常版本重新验证通过。

## 视觉依据与待真机验证

- 事前结构稿为 `assets/hotfix-companion-2-draft.png`，在界面实现前登记在 design.md；已看设计包 002 的亮暗图并对照原型 `app.js` 与 Cindy 的主会话导航源码。结构稿仅说明入口、问候、失败重试和统一输入框位置，不是真机截图。
- `ego-browser nodejs` 返回 `Failed to start ego lite`，当前沙箱无法启动浏览器；没有申请越权，也没有重复尝试。未取得产品亮暗、窄窗、键盘与原生窗口截图。
- 指挥需验证：点击实际侧栏卡片后立即显示该会话及头像名称；更多菜单可进入管理；列表行、设置抽屉、后退/前进、失败重试及跨工作区恢复；首次问候、重开不重复及重置后的新主会话；亮暗、窄窗、Tab/Escape、关闭后焦点恢复、减少动态/透明。
- Sumi 最终结果见本会话检查简报；本回执不把自动检查或结构稿等同于真机验收。无待裁决公共接口问题。

## 续修：退出引导后无模型打开会话（2026-11-27）

指挥网页复验发现，卡片已显示真实问候摘要，但打开会话后被“配置模型”引导遮挡。本轮第一步重新执行既有 design.md 的 `boundary confirm`，保持本切片范围，不提交、不推送、不改依赖与 lockfile。

### 根因与修复

- `TaskSessionProvider` 内部的 `MessageEditingProvider` 使用“连接代际/工作区/会话”作为 key。原 `AppOnboarding` 位于其子树内，打开任何新会话都会重建引导组件，局部 `dismissed` 又回到 false；`missingSteps` 随即把缺少模型重新解释为需要展示全屏引导。前一轮验收停在导航 hook/reducer，没有挂载完整 App，漏掉了这层真实组合。
- 将 `AppOnboarding` 提升到常驻 `TaskRuntimeProvider` 下，与会话作用域并列。引导仍在本窗口启动时按真实缺项出现；退出、启动已就绪或完成后，后续会话/工作区切换、模型列表缺项不再自动进入引导。未增加持久化格式、跨用户状态或隐藏的模型运行分支。
- 原输入器提交成功调用回调后会立即清空草稿，而无模型不是其阻断判据。现在 `ComposerDock` 提供当前任务选择/默认模型的真实可用性；发送按钮与表单提交共用同一模型阻断判据。无模型时可阅读问候、编辑输入，发送不调用宿主、不清空正文或附件；已有有效任务模型、模型组或默认模型时沿原发送路径执行。
- 输入框内提供“尚未配置模型 · 配置模型”，直接打开“模型供应商”设置，配置时保留草稿，不转入引导。已有配置但所选模型不可用时如实提示“当前模型不可用”；配置过模型的用户仍可用原选择器切换。真正无模型时不再重复显示底部空模型入口。
- 保存已有排队内容不发起新的模型运行，保留其原保存路径；停止在途任务及具有独立接收方的输入继续走既有契约，未将主模型要求强加给贡献方的独立处理链。
- 实施前结构稿为 `assets/hotfix-companion-2-model-draft.png`，已追加到 design.md。新增提示只消费主题字号与颜色 token，无新增动态或透明效果。

### 本轮接口与真实接线

- 应用内部 `AppComposer` 新增可选 `modelReady`；组合根通过 `ComposerDock` 接线，默认不改变未传该属性的独立展示实例。新增可用性与发送门控函数守住任务选择优先级；模型组最终合法性仍由宿主判断。
- 没有新增宿主 RPC、插件协议字段或产品数据样本。验收包只增加应用资产源码别名，复用原有依赖和类型声明；核心选择登记增加对应源码及受影响用例，没有放宽门禁。
- 验收包新增完整 `App` 场景：启动并退出引导 → 点击真实插件侧栏卡 → `main` 的会话标识为目标 → 顶栏头像与名称等于该会话身份 → 唯一助手消息包含档案问候 → 可输入 → 无模型发送不触发 `host.submit` 且草稿保留 → 配置按钮打开模型供应商设置，草稿仍保留。
- 上述场景会话、插件、导航、日志与历史均走真实 `dispatchControl`；模型列表在传输边界使用空配置夹具，因为 jsdom 的 URL 环境不能加载宿主静态模型目录。无模型事实由该夹具明确给出，模型服务未联网。Canvas 使用空实现，不将 jsdom 当作像素验收。

### 新鲜验证与区分力

| 命令                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | 结果                                      |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------- |
| `pnpm --filter @topos/app exec vitest run test/features/conversation/ui/composer/model-required.test.tsx test/integration/onboarding-session-navigation.test.tsx test/features/models/ui/composer-configure.test.tsx test/integration/session-queue-wire.test.tsx test/app/shell/use-navigation-history.test.tsx test/app/routing/session-open.test.ts test/app/composition/hidden-session-open.test.ts test/app/composition/resolve-conversation.test.ts test/app/composition/sidebar-sections.test.tsx test/app/composition/guarded-workspace-commands.test.tsx` | 10 文件、28 条通过                        |
| `pnpm --filter @topos/plugin-acceptance exec vitest run test/host/companions-session-wire.test.ts test/package/plugin-no-platform-path.test.ts test/package/plugin-no-platform-layout.test.ts test/package/platform-plugin-ownership.test.ts test/package/platform-neutral-vocabulary.test.ts`                                                                                                                                                                                                                                                                     | 5 文件、43 条通过；含两条真实宿主接线用例 |
| `pnpm --filter @topos/app typecheck` 与 `lint`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | 均通过                                    |
| `pnpm --filter @topos/plugin-acceptance typecheck` 与 `lint`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | 均通过                                    |
| `git diff --check`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | 通过                                      |

红测：完整 App + 宿主场景先复现引导重开；实际 ComposerDock 用例先复现无模型仍调用发送并清空输入。普通任务两个会话连续切换、启动已就绪后移除模型、配置入口、任务模型覆盖默认、不可用模型及模型组均有行为覆盖。有模型正常发送验证的是原回调收到模型档案与完整草稿，并未调用外部模型服务。

回归时发现排队编辑被新模型阻断误拦，沿实际保存路径修复后原 6 条队列用例通过。队列旧用例仍有 jsdom Canvas 未实现和 antd `iconPosition` 弃用告警，没有测试失败。

手工变异：把引导放回带会话 key 的子树，普通任务导航用例 1 条失败；去掉无模型发送阻断，草稿保护用例 1 条失败。两次均以原始字节备份及 SHA-256 校验还原，随后正常版本重新运行上述验证通过。未运行全仓测试；最终 Sumi 命令为 `node ./node_modules/@fantasticit/sumi/dist/bin.js run check`，结果见本会话最后简报。

本轮未重复尝试已确认受沙箱阻塞的浏览器。请指挥继续以网页版/桌面复核：无模型启动退出引导后连续打开伙伴与普通任务；顶栏身份和唯一问候；输入、点击发送、直接配置模型及返回后草稿；配置有效模型后正常提交；亮暗、窄窗、键盘焦点。没有待裁决接口问题。
