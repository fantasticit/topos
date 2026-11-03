# 打包后插件不可用：只读诊断（2026-11-02）

## 范围与结论

这份诊断只针对当前 worktree、`~/.topos` 的本机记录，以及 `desktop-packaging-20261102` worktree 中可读取的产物；尚未取得用户实际出问题的安装包、对应日志或插件页截图。因此**不能断言用户那一份包中“大部分插件”确实加载失败，也不能把已确认的界面旧状态缺口等同于整份用户报告的唯一根因**。

已确认两件事。第一，后台激活结束后 Host 会发目录失效通知，但 App 对同一次 `plugin.list` 的重读只更新 `pluginCatalog`，不更新 `capabilities`；就绪提示、模型绑定和启用摘要可能保留激活前的旧值。这是可复现的界面状态错误，属于假设 A 的一部分。第二，本机消息通道存储当前 `connections` 数量为 0，却有 1 条历史 `binding`；打开微信**插件开关**不会自动建立消息通道连接。微信通道与模型渠道也不是同一份配置。当前证据不足以确定用户所说的“没有通道”具体指消息通道连接、模型渠道，还是另一张插件卡的状态。

## 1. 实际激活与打包字节

- 本机 `~/.topos/logs/daemon.log:589-625` 记录一次 `structural` 校验、发现 28 个候选且拒绝 0 个；控制面于 `startup.ready` 后开放，28 个插件逐个记录“激活完成”，随后 `plugins.settled`。其中消息通道拥有者、微信提供方和自动化分别见 `:599-602`，未见这一轮的失败或超时。
- 同一日志 `:638-674` 的另一轮也发现 28 个候选、拒绝 0 个；28 个均激活完成，包括 `:648-651` 的消息通道相关插件，`plugins.settled` 见 `:674`。`plugins.settled` 不是逐插件就绪报告；这里只能据“激活完成”行判断加载/激活结果，不能推出每项外部服务、账号或模型配置均可用。
- `:676-677` 是另一次启动碰到同一数据根已有进程的单实例拒绝，不能误算为插件激活失败。`~/.topos/daemon-health.json` 当前只给进程和心跳生命周期，没有逐插件状态。
- 读取 2026-11-02 打包 worktree 的 macOS `.app/Contents/Resources/plugin-catalog/plugin-catalog.json` 与 Windows 免安装目录 `plugin-catalog/plugin-catalog.json`：两者各有 28 项，逐项检查 `packageRoot` 和 manifest 声明的 runtime/migration 入口，缺失数均为 0。打包脚本负责铺目录（`packages/topos-desktop/scripts/build-sidecar.mjs:275-298`），Tauri 资源清单包含 `plugin-catalog/**/*`（`packages/topos-desktop/src-tauri/tauri.conf.json:71-75`），Windows 免安装验收至少检查目录清单（`packages/topos-desktop/scripts/portable-package.mjs:239-255`）。这反驳了“这两份现存产物整体漏装插件入口”的 B；未验证用户实际安装包、所有非入口资源字节、目标 Windows 上的动态加载。
- 运行时发现会记录候选与拒绝数（`packages/topos-plugin-runtime/src/host-runtime.ts:392-407`），激活成功和失败分别改变 verdict（同文件 `:278-334`）。日志只保留激活耗时，失败原因应再看 `plugin.list` 行的 `code/reason`（`packages/topos-host/src/plugin-catalog-rpc.ts:77-109`）；本机这两轮没有失败插件可列，也没有失败原因可报告。

## 2. 消息通道、消费方与界面数据流

1. `@topos/plugin-assistant-channels` 注册进程级 `provided-slot` 和 `connector.list/configure/update` control（`packages/topos-plugin-assistant-channels/src/plugin.ts:29-72`）。微信提供方注册同一槽的 `consumed-slot`（`packages/topos-assistant-channel-weixin/src/plugin.ts:5-12`）；运行时只将活跃代的提供者与消费者配对（`packages/topos-plugin-runtime/src/extension-slots.ts:93-116`）。消息通道运行时从该槽取提供方并创建连接管理器（`packages/topos-plugin-assistant-channels/src/channel-runtime.ts:156-179`）。
2. `connector.list` 从管理器取得**提供方目录、实际连接、绑定**（`packages/topos-plugin-assistant-channels/src/manager.ts:34-41`；`src/connector-control.ts:55-63`）。消息助理界面的空态判断的是提供方目录 `catalog.length === 0`，不是微信插件开关，也不是连接条数（`src/surface/ui/ChannelAssistants.tsx:118-140`）。配置或更新连接会写入本插件的 store，再由本界面操作流程重读 `connector.list`（`src/manager.ts:167-203,204-235`；`src/surface/ui/ChannelAssistants.tsx:66-76`）。
3. 自动化只在设置了投递目标、实际登记投递时，经声明的可选插件间调用请求消息通道拥有者；没有调用端口才在该操作上报不可用（`packages/topos-plugin-automation/src/node/delivery.ts:1-40`；`package.json:19-25`）。它没有消费“微信已连接”的通用就绪快照。其它插件的 `plugin.list` 就绪状态只来自各自 manifest 的 `declares.readiness`，Host 调各插件自己的 control（`packages/topos-host/src/plugin-readiness.ts:68-85`；`src/plugin-enablement-rpc.ts:125-165`）。现存发行清单中，消息通道、微信、自动化均未声明 readiness；因此“微信连接变化应让所有插件的就绪卡片重算”不是当前契约。
4. 微信插件**激活**改变插件目录时，后台激活结束会 `host.emitCatalog('plugins')`（`packages/topos-host/src/plugin-activation-gate.ts:76-93`）；App 已先订阅广播（`packages/topos-app/src/app/bootstrap/use-host.ts:64-79`），信封递增 `catalogRevision`（`src/app/composition/live-state.ts:529-531`），再执行目录重读（`src/app/composition/use-catalog-invalidation.ts:21-38`）。但重读函数只派发 `pluginCatalog`（`src/app/composition/host-commands.ts:43-54`）；首轮读取本来会从同一响应派发 `capabilities` 和 `pluginCatalog` 两张表（同文件 `:98-123`）。卡片的 `needsConfig` 取自 `capabilities`（`src/features/capabilities/data/capability-commands.ts:43-93`；`src/features/capabilities/ui/CapabilityPane.tsx:158-165`）。**断点就在重读投影少了一张表**。配置按钮的可用性还同时看新目录 `state` 与旧能力行 `enabled`（`src/features/capabilities/data/plugin-config.ts:40-59`），所以具体表现取决于哪一列旧值残留。
5. 微信**连接**改变不会自动广播全局插件目录：连接 control 返回新的管理器列表（`packages/topos-plugin-assistant-channels/src/connector-control.ts:76-98`），自己的界面主动重读；代码搜索仅发现后台激活与运行资产路径发 `emitCatalog`（`packages/topos-host/src/plugin-activation-gate.ts:92`、`src/run-wiring.ts:335`）。若某个外部消费方未来把连接状态缓存为就绪事实，需要由该插件或统一的失效契约显式触发更新；目前不能把没有这个广播直接判为本报告的 C，因为现有消费方并不从连接状态计算插件卡就绪。

## 3. 假设实验与判定

| 假设                          | 最小反证/验证                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | 判定                                                                                               |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| A：激活前快照永久留在界面     | Host 门禁用例证明结束会广播（`packages/topos-host/test/plugin-activation-gate.test.ts:66-77`）；App 现有目录失效用例只断言目录变化（`packages/topos-app/test/app/composition/catalog-invalidation.test.tsx:97-135`）。临时写入并运行一个只读状态实验：预置旧 `capabilities.needsConfig`，收到 `catalog` 后 mock `plugin.list` 返回 active 且无缺口；`pluginCatalog` 变 active，`capabilities.needsConfig` 仍为旧值，期望新值的断言红了 1 条（Vitest 输出 `expected '旧状态' to be undefined`）。实验文件已删除。 | **部分成立且已复现**：目录本身会重取；启用/就绪表不会随广播更新。不能据此解释所有“插件不可用”。    |
| B：打包漏插件资源/入口        | 两份现存产物各 28 项，逐个入口存在；本机两轮 28 项激活成功、0 拒绝（上述日志）。                                                                                                                                                                                                                                                                                                                                                                                                                                 | **对已检查产物的入口级缺失不成立**；用户实际包与非入口资源仍待核对。                               |
| C：微信变化后跨插件就绪未重算 | 消息连接只由拥有者管理；自动化在使用点动态调用；三者无 readiness 声明。微信插件激活有一次全局目录失效，连接增删仅本界面重读。                                                                                                                                                                                                                                                                                                                                                                                    | **不能作为“所有插件不可用”的已证根因**；若用户指出某个具体消费方的缓存状态，再沿其读取链单独检验。 |

实验回执：`pnpm --filter @topos/app exec vitest run test/app/composition/catalog-invalidation.test.tsx test/features/capabilities/data/plugin-config.test.ts` 为 2 文件、11 用例通过，但原有测试没有断言 `capabilities` 随失效更新。`pnpm --filter @topos/host exec vitest run test/plugin-activation-gate.test.ts test/daemon-lifecycle.test.ts` 中门禁 5 用例通过，daemon 套件在收集期因本 worktree 的 `@topos/plugin-node-api` 包入口解析失败而未运行；这是本地测试前置构建缺口，不可算作产品运行故障，也未为本诊断去改构建产物。

## 4. 交给实现代理的修复方向与有区分力验证

- 先处理**已确认的界面投影缺口**：`packages/topos-app/src/app/composition/host-commands.ts` 的目录失效重读应从**同一次** `plugin.list` 响应同时更新 `pluginCatalog` 与 `capabilities`，避免两次读取间状态交叉；检查 `use-catalog-invalidation.ts` 和 `live-state.ts` 的 hydrate 合并是否维持原来的失败保留旧表语义。影响插件页的启用/就绪摘要和配置入口；属于用户可见行为变化，实现前按 `control/rules/ux-design-workflow.md` 在对应 change 留 UX 初稿图片和设计记录。无需引入插件专名到平台。
- 新增 App 用例：用 deferred Promise 控制 `plugin.list` 的激活前 `activating` 与激活后 `active` 两份响应；广播 `catalog` 后断言**目录状态、启用行、模型槽、`needsConfig`、配置入口状态**来自同一份新响应。把新响应的某个 `needsConfig` 改成旧值应杀死用例。另测 `plugin.list` 拒绝时两张旧表均保留；比单断言“调用过一次”更有区分力。这样无需打真实包，也能复现打包时 Windows 较长的后台激活窗口。
- Host 侧补一个控制面顺序用例：可控激活 Promise 阻塞时 `plugin.list` 报 `activating`，放开后发 `catalog`，再次 `plugin.list` 报 `active`；现有 `daemon-lifecycle.test.ts:175-205` 已覆盖主要骨架，可在其上补用户可见的 `enablement` 字段，避免只测目录 `state`。若要排查用户那一份包，再按其平台对实际安装目录执行清单逐项入口/资源核对，并在复现时抓 `plugin.list` 中 `state/code/reason/enablement` 的**脱敏**摘要，勿记录凭据。
- 消息通道若有独立问题，测试应分别控制“插件开关已启用”“提供方已激活”“连接已写入且健康”“消费者执行投递”四个状态，断言 `connector.list` 与自动化调用的实际结果；不要把微信插件激活等同于账号连接成功，也不要为了通过用例让所有插件读取消息通道存储。

## 5. 需要用户补充

1. 实际出问题的是 macOS `.dmg/.app`、Windows 安装版还是 Windows 免安装版？请给版本号或包文件名、安装/解压路径，以及发生问题的时间；现存本机日志与产物未必是用户那一份。
2. 请列出具体哪几张插件卡显示“不可用/不可配置”，并提供当时插件页截图或逐项状态；“没有通道”的原文在哪个页面？是「消息助理」的“暂无可用通道”，还是「设置 → 模型」中的模型渠道缺失？
3. 所谓“打开微信通道”是只启用了微信插件开关，还是在消息助理里完成账号连接并看到“已连接”？当前本机连接存储结构显示 0 个连接、1 条历史绑定（`~/.topos/users/local/connectors/state.json:1`，只读取长度，未复制任何消息或令牌）；若此前确实连成，请说明是否在另一台机器或另一个数据根操作。
