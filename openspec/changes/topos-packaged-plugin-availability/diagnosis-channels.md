# 消息通道提供方目录为空：补充诊断（2026-11-02）

## 结论与范围

指挥方在 `origin/main`（`7d18084da`）的全新隔离数据目录中，观察到 28 个插件全部启用、`plugins.settled` 且无激活拒绝，但「助理消息通道 → 配置」仍显示「暂无可用通道」。该空态由 `data.catalog.length === 0` 触发，与连接数量无关（`packages/topos-plugin-assistant-channels/src/surface/ui/ChannelAssistants.tsx:118-125`）。这条真实宿主证据推翻 `diagnosis.md` 第 2 节对**该具体现象**的“不足以证实”判断；它不推翻前文关于 App 的 `capabilities` 重读缺口，也不能单独证明用户每一张插件卡不可用。

**根因是消息通道拥有方在后台服务启动时只读取一次当时的槽消费者，并将适配器数组放进长期存活的 `ConnectorEngine`。** 后到提供方虽已成功激活，槽的下一次读取也能看到它，但已启动的引擎不再读取槽；`connector.list` 只把引擎当前数组投影成目录。反向切换也有缺口：提供方撤销后槽已清空，旧引擎仍持有其适配器。下面的真实注册表加拥有方运行时实验验证了两种方向。

## 1. 从注册表到空目录的断点

1. 拥有方激活时注册进程级多实现 `provided-slot`，同时注册 `connector.list` 控制与后台服务（`packages/topos-plugin-assistant-channels/src/plugin.ts:29-35,47-63`）；槽标识由本插件定义（`packages/topos-plugin-assistant-channels/src/session-projection.ts:7-8`）。微信与企业微信提供方分别注册同一标识的 `consumed-slot`（`packages/topos-assistant-channel-weixin/src/plugin.ts:5-12`；`packages/topos-assistant-channel-wecom/src/plugin.ts:5-12`）。两份 manifest 都将拥有方声明为必需依赖（各自 `package.json:14-22,35-39`），所以激活图会先排拥有方；激活按拓扑序逐个兑现（`packages/topos-plugin-runtime/src/dependency-graph.ts:124-162`；`packages/topos-plugin-runtime/src/candidate-pipeline.ts:222-255`；后台切换走 `packages/topos-plugin-runtime/src/host-runtime.ts:228-235`）。
2. 平台槽**没有缓存配对**。每次调用 `consumers(id)` 都重新执行 `materializePluginSlots(registry)`（`packages/topos-plugin-runtime/src/extension-slots.ts:130-152`）；物化从当前注册表选活跃的提供槽与消费槽并按标识配对（同文件 `:93-125`）。租约取值也复查活跃代与仍存在的消费贡献（同文件 `:162-185`）。因此“槽只在启动时配对一次”这一假设被源码和实验共同证伪。
3. 宿主构造后台服务 context 时提供这份实时槽访问面（`packages/topos-host/src/plugin-background-services.ts:83-101`）。控制器订阅每次激活并重新协调服务（同文件 `:139-161`），但协调条件是服务槽是否仍被期望；已有 handle 的服务不会再启动（同文件 `:271-295`）。它也没有通知服务“同一扩展槽新增了消费者”的接口。
4. 拥有方后台服务的 `start` 同步调用 `createManager`，把 manager 保存在 `active` 实例里；`connector.list` 通过该实例处理（`packages/topos-plugin-assistant-channels/src/channel-runtime.ts:70-108`）。`createManager` 在这里仅调用一次 `context.extensionSlots.consumers(...)`，即时将每个值转成 adapter，传入 `ConnectorEngine`（同文件 `:156-181`）。引擎构造函数将数组保存为 `adapterList`；虽有 `replaceAdapters` 方法，但生产路径没有调用它（`packages/topos-plugin-assistant-channels/src/engine.ts:31-74`；本仓 `rg -n replaceAdapters packages/topos-plugin-assistant-channels` 的生产匹配仅为该方法定义）。
5. `connector.list` 直接返回 `manager.list()`（`packages/topos-plugin-assistant-channels/src/connector-control.ts:55-63`）；管理器的 `catalog` 来自 `engine.adapters.map(...)`，连接与绑定另从 store 读取（`packages/topos-plugin-assistant-channels/src/manager.ts:33-41`）。因此提供方均活跃、连接为零时，目录本应仍包含提供方；当前的空目录来自启动时锁定的空适配器数组。界面直接调用此 control（`packages/topos-plugin-assistant-channels/src/surface/surface-service.ts:55-65`），此处不是 App 的 `plugin.list`/`capabilities` 投影问题。

## 2. 最小实验：反证激活顺序与槽缓存假设

实验脚本只写在 `/private/tmp/topos-channel-order-probe.mts`，以 `node --import tsx /private/tmp/topos-channel-order-probe.mts` 运行，退出码 0。它导入**实际** `createPluginContributionRegistry`、`createPluginExtensionSlotAccess` 和 `createAssistantChannelRuntimeContributions`；用内存 DocStore 与一个最小合法提供方替代账号及网络。每轮启动拥有方后台贡献，再通过其真实 `connector.list` control 读取目录；只改变提供方注册在启动前还是启动后。回执：

| 顺序               | 启动后目录 / 槽消费者 | 提供方到达后目录 / 槽消费者 | 撤销提供方后目录 / 槽消费者 |
| ------------------ | --------------------- | --------------------------- | --------------------------- |
| 拥有方先、提供方后 | `[] / 0`              | `[] / 1`                    | `[] / 0`                    |
| 提供方先、拥有方后 | `["fixture"] / 1`     | `["fixture"] / 1`           | `["fixture"] / 0`           |

第二行是反证对照：同一份 adapter 在拥有方启动前可见时目录正常，排除了提供方值无效、`connector.list` 本身总是空、存储里没有连接等解释。第一行的 `[] / 1` 直接排除了“槽配对迟迟没有刷新”；第二行撤销后的 `["fixture"] / 0` 则证明已启动引擎没有跟随槽收缩。该实验验证真实模块之间的数据流，但没有重启完整 daemon 或调用真实微信授权；完整宿主顺序另由以下接线源码与指挥方实机复现相互印证。

## 3. 为什么 Vite 开发环境也稳定复现；与 #365 的关系

`startFromArgv` 无条件以 `deferPluginActivation: true` 启动 daemon（`packages/topos-host/src/main.ts:735-737`），并非仅打包模式。deferred 模式在发现后先构造并启动宿主后台服务控制器，监听开放后才触发插件激活（同文件 `:454-498`；`packages/topos-host/src/daemon-plugins.ts:37-50`；`packages/topos-host/src/plugin-activation-gate.ts:63-93`）。拥有方先激活是必需依赖拓扑顺序，不是机器快慢或窄时间竞态；其后台服务一出现就会被控制器启动（`packages/topos-host/src/plugin-background-services.ts:245-295,320-330`），随后微信等提供方才激活。`plugins.settled` 仅表示激活及目录广播已结束，不会重建已存在的 manager（`packages/topos-host/src/plugin-activation-gate.ts:84-93`；`packages/topos-plugin-assistant-channels/src/channel-runtime.ts:70-108`）。所以快速开发机同样可能稳定得到空目录。

#365 的后台激活把“宿主已经存在、拥有方先启动、提供方后激活”变成真实进程入口的缺省冷启动顺序（`openspec/changes/topos-deferred-plugin-activation/design.md:31`；`packages/topos-host/src/main.ts:735-737`）。同步激活路径则在创建宿主之前先完成插件激活（`packages/topos-host/src/main.ts:454-466`；`packages/topos-plugin-runtime/src/host-runtime.ts:442-446`），冷启动时不会产生这次的早期空快照。**底层一次性快照缺陷早已存在**：即使不用后台激活，只要拥有方服务在运行中、再启用或停用提供方，目录仍不会跟着变化；控制器只协调后台服务自身的有无（`packages/topos-host/src/plugin-background-services.ts:271-295`）。因此 #365 是冷启动暴露条件，不是槽机制变成静态的原因。

## 4. 其它消费方的实际影响

- 自动化的「结果通知」并不直接从槽读取提供方。它通过拥有方贡献的 `connectors` catalog 读取 `bindings` 与 `connections`（`packages/topos-plugin-assistant-channels/src/plugin.ts:66-72`；`packages/topos-plugin-automation/src/surface/standalone-context.ts:129-171`），选择项只纳入**已有绑定、同工作区且连接允许发送**的会话（`packages/topos-plugin-automation/src/surface/ui/ConnectorDeliveryField.tsx:15-33`）。全新目录无连接时，即使修好提供方目录，这里仍应没有投递目标；这不等于插件不可配置。若已有连接/绑定，catalog 读链仍能取到存储行，但拥有方引擎缺适配器会影响真正发送；自动化在提交时经插件间调用登记投递，而非自己取提供方槽（`packages/topos-plugin-automation/src/node/delivery.ts:30-41`；拥有方 `packages/topos-plugin-assistant-channels/src/delivery-control.ts:49-63`）。不能把它的空选择项直接归因于同一目录空态。
- 外部智能体插件的 `consumed-slot` 是工作执行与团队成员运行时槽，未消费消息通道提供方槽（`packages/topos-plugin-external-agent/src/plugin.ts:104-123`）；不能据此判它也会显示“没有通道”。若用户指另一张具体卡，应按该卡自己的数据源另查。
- 同一拥有方内部的运行与工具贡献共享 `active.manager`（`packages/topos-plugin-assistant-channels/src/channel-runtime.ts:107-138`），因此旧 adapter 数组不只影响配置目录，还可能影响已有连接的收发。会话投影单独在调用时从槽取提供方（`packages/topos-plugin-assistant-channels/src/session-projection.ts:19-35`），是一个正常的动态读取对照。

## 5. 修复方向与区分力测试（本次不实现）

修复应由**消息通道拥有方插件**负责：在提供方集合变化时重新从 `extensionSlots` 取当前提供方，校验后调用已有的 `ConnectorEngine.replaceAdapters`，并使目录读取与收发观察到同一份最新集合；处理停用、代际更换时要停止旧连接的收发并保留已有配置记录。`replaceAdapters` 已实现原子替换与退役逻辑（`packages/topos-plugin-assistant-channels/src/engine.ts:65-74`），但需要由拥有方建立实际刷新时机与生命周期接线。平台槽目前已实时配对且租约会失效（`packages/topos-plugin-runtime/src/extension-slots.ts:137-185`），所以仅改变平台物化算法不能让已缓存的引擎更新。

如果希望平台提供通用的“槽消费者集合变化”订阅或修订号，接口必须只描述槽标识、作用域、消费者代际及撤销，**不得出现消息通道、微信等插件 id 或领域词**；具体的 adapter 替换仍由拥有方执行。是否新增这项通用契约，取决于其它长驻消费者是否也有同类需求；目前本案不要求平台硬编码特例。只在宿主的 `plugins.settled` 后重启拥有方服务无法覆盖运行期启停与热换，且会打断现有连接，因此不能作为完整修复。

建议先在拥有方测试层写失败用例，再补 Host 接线用例：

1. 真实注册表 + 槽访问面 + 拥有方后台贡献：拥有方先启动，断言初始目录为空；随后注册提供方，断言同一个 `connector.list` control 返回新增提供方；撤销或将提供方代置为 draining，再断言目录移除、旧提供方不再接收或发送。当前实现应在“新增”与“移除”断言上各失败，避免仅检查槽本身而漏掉 manager 缓存。
2. Host/daemon 层用可控载入 Promise 重现“拥有方激活并启动后台服务 → 提供方激活 → `plugins.settled`”；通过真实 `plugin.call connector.list` 或拥有方 catalog RPC 核对最终目录，而不是只断言 `plugin.list` 两项为 active。可沿 `packages/topos-host/test/daemon-lifecycle.test.ts:173-210` 的真实控制面骨架扩展，并覆盖运行中停用提供方后目录移除。
3. 单独验证同步激活的对照顺序（所有提供方先激活、宿主后构造）正常；这样能区分 #365 暴露的冷启动顺序与长期存在的动态启停缺陷。

## 需用户裁决

本次根因与修复归属无需用户裁决。若计划把槽变化通知扩成平台通用契约，需要先确认是否要把其它长驻槽消费者纳入同一改动范围；当前可以在拥有方插件内完成本案修复。
