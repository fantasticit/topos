# 设计：一个插件拥有一条完整纵向切片

## 一、总裁决：加深现有 Plugin Module

现有 `KernelPluginRegistry` 是唯一插件 Seam。本轮扩展它，不另建 `ToposPluginDefinition`
平行体系。一个插件的 Interface 由包清单、`activate(registry)`、贡献的作用域与错误/降级语义
共同组成。插件的 Implementation 可以拆成多个入口，但归属、冲突、撤销和诊断由统一安装器负责。

统一注册面包含八类贡献：

1. runtime：工具、agent extension、提示词目录、提示词上下文、拦截器、模型可见事件、专家；
2. capability：id、依赖、缺省状态、模型槽、配置 schema；
3. control：带插件命名空间的 RPC；
4. cli：内置插件的顶层命令、帮助与执行；
5. lifecycle：process/workspace/session/run 四层 activate/dispose；
6. diagnostic：health、doctor、诊断导出区块；
7. scoped service：插件发布、其他插件消费的作用域服务；
8. ui/presentation：App slot 与纯数据呈现清单。

每项贡献都由 `forPlugin(pluginId)` 绑定归属，插件不得自报 owner。注册失败原子回滚；冲突
fail closed；`disposePlugin` 必须摘除该 owner 的全部进程级与收集面贡献，不能影响其他插件。

owner 的唯一真相是 `package.json.name`，官方与动态插件同样使用完整包名，例如
`@topos/plugin-automation`。`automation` 只是能力 id，不再兼作加载身份。RPC、UI route、
诊断索引使用 canonical owner；提示词 section 使用既有净化函数生成 owner 前缀。

拦截器按 `preparation | extension` 阶段执行，缺省为 `extension`。官方与动态受信插件
使用同一阶段契约，官方顺序统一迁至插件顺序区间，不通过 builtin provenance 绕过校验。
阶段不会改变 owner 归属、权限或撤销规则。

## 二、单一发行目录

新增 `@topos/builtin-plugins`。它只聚合官方插件 Module，不具体化任何 Seam，因此不是第三个
组合根。它按目标导出浏览器安全、Node、CLI 与 UI 目录；插件 descriptor 只有一份。

host、CLI 与 App 只依赖 catalog 和通用安装器。新增官方插件允许修改插件包、catalog 与
lockfile，不允许修改四个通用宿主的领域分支。用户插件继续由 `<home>/plugins` 动态发现，
无需 catalog。

## 三、组合根与 Adapter

组合根只回答“这个宿主用哪个 Adapter”，不回答“这个插件如何工作”。通用宿主 facts/ports
包括 ProcessContext、工作区/会话/运行 facts、模型绑定解析、时钟、事件出口、审批、运行发起、
后台健康、进程锁与 IO。

- host Adapter 提供常驻生命周期、控制面、UI bridge、后台健康和无人值守运行发起；
- CLI Adapter 提供一次性作用域、命令 IO、daemon 健康，但不启动常驻 worker；
- 测试 fake 是第二个真实 Adapter，用来验证 Seam，而不是 mock 某个具体插件实现。

CLI 提供 `openProcess/now/daemonHealth`；`openProcess` 返回组合根已经具体化的进程及其
disposer，插件不能复制宿主配置解析。健康服务保留完整 `HealthVerdict`，不抹去原因与时间。
运行 Adapter 提供模型配置读取、fetch、命名空间配置读取、能力可用性与 lifecycleId；
模型端口的选择策略归插件，实际 transport 与配置事实归组合根。

插件不得接触 `ToposHost`、CLI 内部 dispatch 或 App store。需要插件专有语义时，Interface
归插件包；需要宿主事实时，经通用 port 传入。

需要公开只读目录的 control contribution 可声明 `catalog` 组名。宿主的 `plugin.catalog`
只调用已经显式标记且启用的贡献，返回 `{owner, items}[]`；App 不解释插件 payload。
插件间目录消费者负责解释自己的协议，宿主不再知道技能、专家团等目录方法名。

## 四、四层生命周期

生命周期与既有作用域一致：用户/进程 → 工作区 → 会话 → 运行，引用只许向上。每层安装
返回幂等 disposer，关闭时逆序撤销。automation 的循环、app-theme 的 watcher 属 process；
MCP 连接与 memory repository 属 workspace；team/subagent 派生关系属 session；context
压缩与工具面属 run。

运行中批准声明 process lifecycle、scoped service 或 runtime context 的插件时，整包延期并返回
`restartRequired`；同批依赖它的能力也传递延期。批准写入信任账本，但延期 owner 不进入运行注册表，
后续 reload 不得让其复活。全新进程才正常安装。纯收集面贡献可立即注册，在后续作用域中消费。
延期期间若包内容又变化，再次批准明确拒绝并要求先重启、再审核新内容，不能假报已批准新摘要。
ESM 无法真正卸载的事实保持公开。

能力关闭与插件卸载是两个不同操作。关闭能力会停止模型工具、提示词、直接拦截器、命令、资产选择
和对应 UI；同 owner 声明多项能力时要求全部有效。历史事件仍可投影。管理控制与 process/scoped
基础设施保持驻留，允许调整配置、查询状态或清除选择；自主后台业务必须在每次执行前检查通用
`adapters.enabled`（定时任务遵循此规则），不能把驻留等同于继续执行已禁用业务。撤销信任、卸载
或安装失败则回收 owner 的全部受管资源及依赖闭包。SDK 不承诺能力开关自动重建全部作用域。

桌面组合根使用持久化的能力偏好；CLI 保留其既有环境变量开关，通过插件声明的 `envKey` 和
`environment` 暴露配置与帮助。二者共享贡献协议，但不暗读对方私有偏好文件。

## 五、控制面、CLI 与诊断

RPC 方法必须是 `<pluginId>.<method>`，重复或越权前缀启动时拒绝。`control.ts` 只保留核心方法
与 generic registry dispatch。插件错误使用结构化 `PluginControlError`，由 host 统一翻译
JSON-RPC code。

内置插件可以贡献顶层 CLI 命令：parse、usage、execute 都归插件，CLI 保留 core 命令优先级
和一个通用 `plugin-cli` 分派。第三方插件顶层 CLI 本轮不开放，因为当前 `runCli` 在打开
ProcessContext 前同步解析 argv；改变它会让 `--help` 与参数错误先读盘、甚至弹授信。第三方
插件仍可贡献斜杠命令。

health、doctor 与诊断归 `DiagnosticRegistry`，automation、skill 等不得再向宿主诊断文件写
领域分支。

### 独立界面的主题上下文

新动态 UI bundle 经公开共享协议复用宿主框架，独立 React 根仍不会继承 App 的 ConfigProvider。
使用 Antd 的官方插件通过可选 `@topos/ui-extension/antd` 接收外观服务，在自己的根内建立 provider，
订阅主题变化并在卸载时释放。SDK 默认入口仍不依赖 React/Antd。宿主与插件快照共用外观
表面计算，覆盖原生材质、明暗模式与自定义主题，不能用“原生”一律替换成默认色板。

### 桌面发行的依赖闭包

sidecar 工作区包清单从 host 的生产 `workspace:` 依赖递归生成，不再复制官方插件名单。
外部包从真实消费者的 Node 搜索路径定位包根，允许只导出子路径的包。发行目标先确定当前
消费者所有直接依赖绑定，再递归展开；相同可见源复用，版本冲突保留私有位置，host 根绑定
先于提升的传递依赖。禁止覆盖既有不同源；无法无损展开的遮蔽循环明确拒绝。

验收必须使用没有开发树 `NODE_PATH` 的真实 Node 加载发行树，检查入口、资源、凭据与停机，
不能只检查 dist 存在。新增插件只需自身依赖与 catalog 登记，不再要求手工修改桌面铺包表。

诊断选择使用 `plugins[canonicalOwner] = resourceIds`，归档使用 `plugins[canonicalOwner]`。
插件提供通用 target（resourceId、label、detail、sessionRefs），注册器绑定不可伪造的 owner；
App 用同一资源选择器渲染，宿主只合并通用 sessions/doctor/heartbeat。退役内部的
automation 专属选择与归档 JSON shape，不在 host 留兼容领域字段。

## 六、插件间服务

新增按作用域解析的 `ScopedServiceRegistry`。它不属于 core 的十个能力接缝：token 由拥有
该概念的插件定义。work 发布工作项存储/执行体注册；subagent、team、workflow、memory 消费。
依赖解析按 descriptor 拓扑排序；必需依赖缺失明确停用，可选依赖允许插件声明的受控降级。memory到work为可选运行期服务依赖，缺少后台工作执行器不应禁用记忆CRUD。

## 七、App UI Extension Interface

React 不进入 core。新增浏览器安全的 `@topos/ui-extension`，插件 UI 与 App 同时依赖它。
动态 UI 使用 framework-neutral `mount(container, input, context): { update, dispose }`，不共享
App私有React context，也不形成app→plugin→app环；静态UI暴露同一接口。可选的
`@topos/ui-extension/react`复用根并延迟到微任务卸载，避免宿主React提交阶段递归卸载。
同容器重新挂载递增generation并重置组件状态，旧释放句柄不得伤及新实例。

App 拥有以下十二个座位，插件只能入座，不能增加座位：

| slot                  | kind                     | scope         |
| --------------------- | ------------------------ | ------------- |
| `transcript.row`      | keyed(event type)        | session       |
| `transcript.tool`     | keyed(tool name)         | session       |
| `transcript.turnTail` | list                     | session       |
| `transcript.aside`    | list(activity/sidepanel) | session       |
| `panes.tab`           | list                     | root          |
| `panes.action`        | list(target tab)         | root          |
| `panes.route`         | keyed(namespaced route)  | root          |
| `nav.item`            | list                     | root          |
| `composer.plus`       | list                     | session-maybe |
| `composer.action`     | list                     | session-maybe |
| `mention.source`      | keyed(kind)              | session-maybe |
| `settings.section`    | list                     | root          |

list 按 order→owner→id 稳定排序；keyed 冲突拒绝，不采取后装覆盖。贡献 id 使用
`<pluginId>:<localId>`，route 使用 `plugin:<pluginId>:<localId>`；后者额外的 `plugin:`
用于与 App 核心路由分区。一次 UI activate 原子化，单插件失败不影响其余；卸载按 owner 撤销。
列表座位同样拒绝重复的 owner/id。卸载使尚未完成的异步激活失效，清理句柄幂等，某个
清理函数失败也必须继续释放其他资源，完成后汇总错误。
已启用插件的tab/plus入口在目录为空时仍可见，内容显示可操作的空状态；停用/卸载才撤销入口。
这替代旧实现按目录非空隐藏入口的行为，确保首次安装和空目录用户仍能找到管理路径。

`transcript.row` 只能返回受限的 insert/upsert/remove 操作，不能直接改 TranscriptState；
未知事件或坏 renderer 降级到 L0 `PresentationCard`。composer获得通用引用插入、草稿写入、会话准备与路由能力，不获得AppState。
消息编辑通过独立messageEditor句柄保留键盘/focus/候选插入，不将私有编辑器对象暴露给插件。

插件资源仍与 App 同 realm、同权限。registry 是 Interface，不是安全边界；授信与内容摘要
仍是唯一加载闸。

UI 服务通过只读 catalog、owner-bound control、导航与通用 textEditor mount 端口提供。
模型 catalog 不暴露凭证；control 严格校验完整 owner 前缀。textEditor 由 App 复用既有
编辑器实现，插件只拿受控文本和生命周期，不拿 AppState 或私有 hook；迁移不得把技能引用
芯片与键盘交互退化成普通 textarea。

座位可提供 `mountIcon`，使新插件不必为了一个图标修改 App 图标闭表；简单图标仍可使用
宿主通用 token。mount 可通过 `onDispose` 提前登记资源，保证中途抛错也能回收已经分配的资源。

## 八、纯数据呈现清单

工具、assignee 与 process kind 不是 React 座位，归插件自己的
`PluginPresentationManifest`：

```ts
interface PluginPresentationManifest {
  tools?: Record<string, ToolPresentation>;
  toolPatterns?: ToolPresentationPattern[];
  assignees?: Record<string, AssigneePresentation>;
  processKinds?: Record<string, ProcessKindPresentation>;
  replay?: Record<string, ReplayPresentation>;
}
```

工具包含 label、tone、icon、markdown/plain 输出和有限 `SummarySpec`。复杂摘要应由生产端
写进事件，不通过 RPC 传函数。App 只保留 core 工具 manifest 与未知工具的通用兜底。
每个插件用 parity test 保证“实际工具集合 == 自己的 manifest keys”。

`SummarySpec` 是有限 JSON 表达式：field、literal、firstLine、count、coalesce、join、map、
lookup、when。求值有深度、节点数与输出长度上限；失败退回无摘要的 L0，不执行任意脚本。
动态工具名使用插件自有 `toolPatterns`（prefix/separator/labelPrefix），精确声明优先，
相同前缀冲突拒绝；模式与静态呈现数据共享批次级事务和 owner 撤销。

## 九、十四个插件的归属

| 插件                | 主要纵向贡献                                                                      |
| ------------------- | --------------------------------------------------------------------------------- |
| work                | runtime、工作项 scoped services/executors、RPC、work rows、assignee/tool manifest |
| subagent            | runtime、session lifecycle、专家 tab/plus/mention、subagent rows/process          |
| team                | runtime、session/workspace lifecycle、团队 RPC、团队 UI、member rows/process      |
| workflow            | runtime、CLI list/show、workflow process manifest                                 |
| memory              | runtime、模型槽、workspace lifecycle、RPC、settings                               |
| context             | prompt/interceptor/run lifecycle、usage RPC、context rows                         |
| artifact            | runtime、CLI、library RPC、artifact rows/turnTail                                 |
| skill               | runtime、CLI、install/RPC/doctor、技能 tab/plus/mention                           |
| app-theme           | runtime、process watcher、RPC、主题 settings                                      |
| image-understanding | runtime、模型槽、tool manifest                                                    |
| image-generation    | runtime、模型槽、L0 image 与可选 tool renderer                                    |
| mcp                 | workspace/run lifecycle、RPC、CLI、MCP tab、动态工具 manifest                     |
| wiki                | runtime、slash command、tool manifest                                             |
| automation          | runtime、RPC、CLI、process lifecycle、health/diagnostic、nav/route                |

App的插件管理恢复入口、核心设置与工作区管理仍是宿主能力，不依赖业务插件才能恢复。
资料库导航、产物与file引用由artifact插件提供；开发插件按钮由skill插件贡献panes.action。

## 十、迁移波次

1. W0：registries、installer、catalog、UI SDK、fixture vertical-slice；
2. W1：automation 完整参考迁移，先通过 deletion test；
3. W2：context、wiki、image-understanding、image-generation 并行；
4. W3：artifact、skill、MCP、app-theme、memory 并行；
5. W4：work 发布 scoped services；
6. W5：subagent 与 workflow 并行，team 等 subagent 稳定后迁；
7. W6：统一删除 host/CLI/App 旧表与特接，运行全仓门禁。

## 十一、架构门禁

- core `src/**` 永远禁止 import 官方插件；
- host/CLI `src/**` 禁止直接 import 官方插件，且不得出现具体 plugin id/config key/model slot；
- `control.ts` 禁插件 `*_METHODS` 展开；能力列表不得再是静态 `CAPABILITY_BLOCKS`；
- prompt/tool/flag/config 装配不得逐插件列举；
- App 通用层不得出现官方 plugin id、工具名、assignee、事件或 automation route；
- 删除任一插件及 catalog 项后四个通用包通过构建和测试；
- 撤销信任/卸载后 RPC、CLI、lifecycle、diagnostic、UI 与进程级注册全部退出；能力开关只停止运行贡献与对应 UI，保留管理控制用于调整配置和清除选择。声明式资产选择入口仍须拒绝已停用能力，不能选成功再静默退化；
- L1 缺失或坏掉时 L0 仍可见；单插件错误不拖垮宿主。

## 十二、实现期补充裁决

- 四层生命周期按真实身份缓存：桌面会话跨多次运行保留，运行结束仅释放run；归档释放session，宿主退出逆序await剩余作用域。创建失败先回滚已构造服务，再隔离失败owner及依赖者，健康插件继续服务。
- 会话选择是基础资产引用，不是专家领域配置。引用kind开放并可携带provider；core只读写现行引用格式。既有team.json路径保留是存储兼容，不增加种类分支。仅缺失或遗留格式经既有control catalog的asset-selection组交给插件解析；显式none不回退，坏记录明确报错，多提供方同时非空确定性拒绝。
- 产物插件在能力初始化时幂等建立自身交付与草稿落点，并通过运行补丁声明额外写根。相较旧实现，未派生运行时也可能提前出现空目录；接受此可见差异以避免反向依赖团队或子代理。路径必须经工作区真实路径边界校验，不创建任意用户extra roots。
- 插件配置通知统一为configuration信封，仅携带namespace，不广播配置值；内部旧desktop/appearance事件随迁移退役。
- 工具上下文callId按调用独立绑定。插件持久事实可携带sourceCallId精确关联工具调用，历史缺字段按可见工具行降级，不根据owner推测关联。
- removePlugin只接受精确包owner，静态发行插件不可经该端口删除；动态插件卸载返回restartRequired，不接受任意文件路径。

- transcript.aside的sidepanel区域由通用宿主布局管理宽度、键盘调整、焦点恢复与activity互斥；参与者、收发消息、幂等重试及可见时轮询属于subagent插件。team通过既有单向依赖贡献成员解析与唤醒，subagent不得反向importteam。
- UI会话事件为冻结副本，监听器失败不能中断共享传输；sessions.ensure不发送文本、不改草稿，并对工作区/会话切换和并发创建做代际保护。头像资源经公开catalog读取，不在App调用expert专用RPC。
- composer.plus可以声明命令查询、执行与独立图标。菜单保存精确贡献对象，卸载或同id重新装载后旧闭包不可执行；宿主reserved-command-names目录提供完整保留名，不能拿过滤后的菜单当冲突裁决全集。
- mention.source拥有引用查询、打开及parseLegacy兼容解析。宿主不认识skill/expert/file类别；历史文本无提供者、多提供者冲突或解析失败时保留原文，禁用插件的引用退化为文本，持久日志不变。
- 动态UI声明唯一bundle入口和CSS列表；插件实现与非共享依赖内联，公共框架通过下文的共享运行库协议提供。入口与样式URL携带已批准内容digest，避免重新批准新版本命中旧ESM缓存；撤销时使探测、导入、样式与connect等待失效，迟到资源仍需清理。取消不能撤销已经求值的同realm代码。

### 拦截阶段与独立发行

升级 `topos-plugin-open-surface` 的旧“官方低序号、外部高序号”裁决：`RunInterceptor.phase`
只有 `preparation` / `extension`，省略时为 extension。先按阶段，再按 order/id 排序。
全部官方拦截器改为 preparation，原 order 整体加 100 保持相对次序；所有插件仍须 order ≥100。
已授信外部插件同样可声明 preparation，这不是安全特权；L2 同 realm、同进程权限的事实不变。
静态 builtin provenance 仅用于“同 owner、同实现身份”的进程注册引用计数，不再绕过序号检查。
提示词来源、前缀和安全序号闸完全不变。core 不保留官方插件序号闭表。

十四个官方包均发布 `toposKernel` 与实际 `dist/plugin-entry.js`，导出统一 activate；
UI 指向 `dist/ui/bundle.js`，CSS 由 module.styles 描述。
发行测试复制每包 files 中的真实字节，在正常 Node 依赖安装环境中走
discover → unknown → confirm → activate → trusted → owner dispose，不以伪造模块替代官方入口，
也不放宽摘要扫描对包内越界软链的拒绝。外部顶层 CLI 的发现/授信时序限制仍保留。

### 生命周期收尾、历史归属与统计

作用域管理器关闭父层时先逆序 await 所有已安装后代；任意清理失败仍执行其余释放，最终聚合错误。
用户中止是可重复的 session scope 通知，不等同释放：空闲主运行期间仍在执行的会话作业也会收到取消，
正常 run 结束则不取消跨 run 持续的 session 工作。

capability 的 `assetKinds` / `assetSelectionMethod` / `derivedSessions` 是只读归属元数据。
显式 provider 与 kind 必须同时匹配；历史缺 provider 时按声明唯一解析，多认领或无认领拒绝。
派生会话按最近标记识别直接父节点；即使运行能力关闭，历史列表仍消费声明，避免子会话冒充用户任务。

统计投影复用 owner-bound diagnostic 的 `statistics(records)`，返回 metric → CountMap。
核心基础统计不识别官方事件或工具名，`SessionStats.plugins[owner][metric]` 只做逐键可结合合并。
重复 metric 拒绝该贡献并产生 `pluginIssues`；坏投影不会打断基础统计及其他 owner。
历史持久事件格式保留，但旧现算统计 JSON 的 skills/subagents 闭表退役，由所有者重新投影相同事实。
诊断同样按 `plugins[owner][diagnosticId]` 汇集，host 不保留旧领域兼容字段。

### 工作项善后归属与可见差异

成员写回的 `settleGuard` 归团队插件，复用其唯一编排权判据；派发失败的 `rollbackStalled`
归工作项插件，读取在飞工作项集合、当前状态和完整执行者信封。信封按结构比较，忽略对象键插入顺序，
不再由宿主按成员名作专属分支。两者分别接在真实成员收尾与工作项执行器路径，不保留宿主备用实现。
停摆消息不再维护跨插件执行者名称闭表；对所有不透明派发键使用通用措辞，仍保留工作项标识、
原始启动错误及四种善后结果对应的任务列表操作。未知执行者键不再直接作为产品名称展示。

定时任务旧的进程级 scheduler/downtime 弱表注册入口在零消费者后退役；
调度状态和停机事实只通过通用 process/control/runtime Adapter 提供，防止与正式插件安装器并行存在第二套装配。

### 显式初始化与环境帮助

专家、团队与流程插件通过只读 `workspace-scaffold` catalog 返回 `{path, contents}` 模板声明。
CLI 只在 `init` / `ws new` 的显式初始化动作中消费，检查相对路径、父目录符号链接与跨插件
内容冲突，再以独占 `wx` 写入；重复执行保留已有文件，不在 workspace 生命周期中隐式铺设。
相同路径和内容可以去重，以便团队经既有单向依赖复用专家模板；不同内容必须拒绝。
模板解析与示例语义测试属于各插件，CLI 只验证通用写入、禁用、隔离和幂等协议。

环境帮助同样来自插件能力描述：`envKey` 生成布尔开关说明，`environment` 的 `{key, description, notes?}`
描述非布尔配置。CLI 不解释团队选择或上下文窗口，也不维护环境字段闭表；配置项仍可被用户发现。
静态官方安装完成后，CLI 与 host 都将已安装 owner 交给动态加载器，磁盘同名包不得重复激活或
以失败回滚删除现有官方贡献。

### PR53 评审补充：独立插件的呈现契约

授信确认以 `KERNEL_REGISTER_KEYS` 为唯一顺序来源，标签使用完整的
`Record<keyof KernelPluginRegistrations, string>`。兼容清单中未出现的可选栏位，不允许新注册面
存在于运行时却遗漏于确认卡片。

`PluginCliCommand.help` 使用三类语义行：`command(args, description)`、
`option(syntax, description)`、`note(text)`。参数不含宿主和顶层命令名，CLI 统一处理缩进与
终端显示宽度。非空结构化帮助优先，旧 `usage` 继续兼容但不附加重复摘要，均缺席时显示 summary。
插件帮助默认限制为 78 显示列，终端更窄时跟随终端；描述列最多 32 列，长用法与描述分行，
续行保持缩进且不截断内容。该折行规则只覆盖插件生成段，不改变核心历史静态帮助。
开关与参数分组；关闭某个 envKey 后的连带影响使用运行时同一能力依赖解析器计算，不复制官方依赖表。

`PluginDiagnostic.collect` 可缺席，统计或归档贡献不伪造健康项。保留 `unknown` 返回类型以兼容
旧 TypeScript 插件；新作者可用 `PluginDiagnosticSnapshot` 表达原始事实和可选
`presentation: {label, summary, detail?}`，后者是人类报告的唯一呈现口。
原始数据仍供机器消费者和归档使用。doctor 的通用转换同时处理 CLI 的 owner:id 扁平键与
Host 的 owner/id 分组；文本分别限制 160、1024、4096 字符，不执行访问器。摘要与详情的自然换行
（CR/LF/NEL/Unicode 行段分隔符）折成空格，原始事实不变；名称仍须单行，空白、其他控制字符与
超长内容仍拒绝。详情独立校验，坏详情不丢弃有效名称和摘要。未知或坏呈现的兜底摘要显示精确
owner:id 并说明摘要缺失或格式无效，归属中的控制字符转义，不泄漏原始 JSON。最终列表按名称的
中文顺序排序，同名以 key 稳定排序。核心报告四行稳定，插件区长度按实际贡献决定。
索引形态由消费者显式传入 `flat` / `grouped`，不能用 owner 是否含冒号推测；这类 owner 当前可被清单解析器接受。

`PluginPresentationManifest.icons` 是 owner 绑定的图标数据表，键为 `<owner>:<localId>`，
值为 `{paths: readonly string[]}`。只接受有界 SVG path 几何语法，不接受 XML、外链、HTML、
函数或样式。固定 24×24 视框、currentColor 描边；每批 64 枚、每枚 32 段、单段 4096 字符、
每枚总长 16384，数值有限且绝对值不超过 1000000。与其他呈现同批原子登记、冲突拒绝、
owner 撤销及重装隔离。新命名空间引用必须同 owner 且存在；旧 token 兼容，未知 token 注册时
告警但只回退图标、不回退合法 tone。App 用通用 SVG 渲染器和注册表订阅消费，已挂载节点也随撤销降级。
局部降级走独立警告记录与可选 `feedback.warning`，不冒充插件加载失败；已有 error 通道保持原语义。

宿主测试只验证通用机制，使用合成贡献覆盖新增、移除、不同 owner 和多层依赖，不约束官方插件数量。
官方工具声明与 UI 呈现完整性归发行目录，允许仅提示词插件、直接工具贡献和插件自带图标。
这不是删掉审计，而是将插件内容约束放回发行所有者，避免 App 用源码正则生成第二张业务清单。

### PR53 评论 6—8：共享依赖、提示词隔离与目录对称性

#### 公共 UI 运行库共享

独立发行不等于重复内联框架。退役“新动态 bundle 必须自带 React/ReactDOM/Antd”的裁决：
新增可选 `@topos/ui-extension/shared-runtime`，默认 SDK 和该协议入口自身都不导入框架。
App 在动态插件求值前懒加载一次公共库 Adapter，将公共模块导出发布到
`Symbol.for('topos.ui.shared-runtime.v1')`，ABI 为 `1`。发布表及其导出快照只读；同一运行时
不能被不同版本或不同实现覆盖。

支持的 specifier 固定为 `react`、`react/jsx-runtime`、`react/jsx-dev-runtime`、`react-dom`、
`react-dom/client`、`antd`。构建时从实际消费者的依赖解析路径读取精确版本，生成可摇树的
按导出校验调用；运行时同时核对 ABI、精确版本和实际使用的导出，不把 semver 主版本相同
当作兼容承诺。React/Antd 内部路径和同一插件依赖树中的版本分歧明确拒绝。
公开导出在独立生产条件进程中枚举，不受构建器的开发模式或模块缓存污染；并发解析先同步
认领版本，再共享枚举 Promise，避免两个消费者在异步等待中绕过版本分歧检查。

插件实现、SDK 适配器及其他非共享依赖仍随 `dist/ui/bundle.js` 内联，同包 CSS 由 `styles`
声明。构建检查真实 metafile，拒绝再次内联三种公共框架或留下外部模块/资源 import。这里
采用同 realm 的显式共享表，不使用 import map，不暴露 App store、私有 hook 或 Context。
独立根仍通过 appearance 服务建立自身 Provider；共享框架不改变主题、挂载和清理职责。

缺少运行库、ABI/版本不符或缺公开导出，只令该动态模块加载失败；既有逐 owner 装载器记录
原因并继续其他模块，不静默回退第二套框架。旧自包含 bundle 不依赖共享表，保持原加载兼容。
新共享 bundle 不能承诺兼容未提供协议的旧宿主，发行者必须匹配目标宿主版本。

静态官方 UI 的 `./ui` ESM 入口仍由 App 构建合并依赖，与磁盘上用于独立发行的动态 bundle
是两个入口；不能把重复发行字节解释成 App 启动下载了同等份数。动态产物与 App 总体体积
分别验收，前者减少不自动等于后者同比减少。

#### 插件提示词按 owner 拒绝

工作区 `PromptSource` 显式开启 `isolatePluginErrors`，按 `origin.kind === 'plugin'` 的
`origin.plugin` 归组全部目录，不区分官方或动态插件的容错待遇。`thirdParty` 只保留既有
前缀检查职责，不成为容错特权。无 owner 的核心/宿主来源不进入隔离分支。

读取或 frontmatter、id、order 校验失败，拒绝该 owner 全部目录；不能保留同 owner 中刚好
解析成功的一部分。装配继续按 owner 处理未知 flag、缺变量与重复 id：冲突涉及多个插件时
同时剔除相关 owner，不按枚举顺序选赢家；冲突涉及核心时保留核心、剔除插件。条件与插值
仅在当前上下文求值一次，通过后才提交整批本轮正文。合法关闭的节不插值；失败的读取结果
不形成永久成功缓存，修复后可以恢复，装配上下文变化也在下一轮重新判断。

核心与宿主的坏提示词、非法覆盖、核心标志/变量重名及空装配仍严格失败。低层解析器、
`assemblePrompt` 和未启用隔离的 `createPromptSource` 保持严格行为，不全局吞掉异常。
`SourceAssembledPrompt.issues` 返回 owner、phase、code、sources、message；内置来源始终
返回此字段，类型保持可选以兼容旧宿主提供的 `PromptSource` 实现。

真实 Agent 通过来源装配，不再先取裸 sections 而丢失 owner 边界；核心上下文重名闸仍共享
同一函数。每项隔离以 `PLUGIN_PROMPT_ISOLATED` 写入 `session.notice` 并发出 notice，包含
所属插件、错误码、来源和修复动作。诊断不插入模型正文；最终实际正文与来源照常写入
`system.prompt`，模型可见信息仍能从日志重建。

该机制仅拒绝**目录提示词贡献**，不是撤权或整包卸载，不自动撤销该插件的工具、服务或
生命周期；也不承诺隔离插件任意同进程代码的故障。既有撤权与资源回收机制保持独立。

#### UI 目录只聚合标准模块

定时任务 UI 与其他插件一样直接导出 `owner`、`activateUi` 与呈现清单，官方目录统一使用
namespace import 并登记原模块，不再为定时任务重新构造包装对象。历史具名 owner 导出
保留兼容，但不是目录专用协议；新增插件不需要仿照任何专项包装。

### 撤销授权与安装资源的 owner 寿命

撤销信任或卸载不只摘 registrar：宿主先求 capability.requires 与 scoped-service.dependencies 的
传递 owner 闭包，同步摘控制/运行贡献并封住这些 owner 的服务解析、工厂与后台安装，再等待资源释放。
四层作用域按 run → session → workspace → process 释放；同层按实际构造逆序释放，随后关闭 process
生命周期安装句柄。无关 owner 不受影响。释放异常汇总报告，但不跳过其余句柄；重复释放幂等。

作用域工厂与 process 安装器在首个异步安装前交出可撤销句柄。撤销与安装交错时，安装器等待在飞工厂
交还资源，归还其迟到句柄，并拒绝把值重新放入可解析表。运行贡献同样通过 owner-bound scope 安装，
其 services.onDispose 不再成为匿名资源。故障隔离复用同一释放路径，但不等待包围失败回调自身的 open()
Promise，避免循环等待。资源释放完成前，撤销/卸载控制请求不返回成功。

正在关闭的作用域在 disposer 真正结束前仍留在 manager 账本。并发撤权、重复 release、父级释放
和全局 dispose 复用同一关闭 Promise，均等待在飞清理，不能因为提前删表而误报已回收。

L2 同进程事实不变：安装器可追踪的服务、回调与 worker 必须回收；插件绕开安装器在模块顶层建立的
任意副作用以及既有 ESM 模块缓存仍不能可靠撤销，因此 restartRequired 保留。重新批准带 scope/process
资源的插件仍遵循运行中整包延期裁决，不允许在同一进程偷偷复活旧资源。
