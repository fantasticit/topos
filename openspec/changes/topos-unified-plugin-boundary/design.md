# 设计：统一插件协议与零侵入边界

## 1. 不变量

本设计先钉边界，再谈 API。以下七条同时成立，少一条都不算完成。

1. **依赖方向**：core、host、app 不依赖任何具体插件包；插件可以依赖公开平台 API，插件之间只
   通过声明过的依赖与扩展槽相连。
2. **组合根唯一**：具体主机接缝仍只由 CLI 与 host 两个组合根提供。插件只能请求能力，不能自己
   `new` 存储、沙箱、进程执行器或模型传输实现。
3. **模型可见即已记录**：插件事件与投影继续受现有来源印章和 fabricated string 守卫约束。
4. **平台句柄按作用域失效**：用户 → 工作区 → 会话 → 运行；平台注册表不向上层保存下层对象，
   所有签发句柄绑定 scope epoch，作用域结束后 fail-closed。同进程 installed 插件仍能把普通 JS
   对象存入模块全局，平台不虚假承诺能检查其闭包；bundled 插件另以 lint、扫描和生命周期测试守纪律。
5. **来源不改变能力语义**：bundled 与 installed 插件拿到同一注册面；来源只影响授信与更新。
6. **部署位置不改变协议语义**：app 连接本地 sidecar 或远程 host 时使用同一控制与 surface 协议。
7. **按贡献者可撤销**：注册的每一样东西都有 plugin id、作用域和 disposer；不能回答“谁注册的”
   贡献不允许进入生产注册表。

## 2. 术语

| 名称            | 含义                                                               |
| --------------- | ------------------------------------------------------------------ |
| 插件包          | 带 `package.json#toposPlugin` 的可分发单元                         |
| 插件描述符      | 加载代码前解析出的静态、可审计事实                                 |
| 插件模块        | 描述符 `runtime.entry` 指向、导出 `activate()` 的模块              |
| bundled 来源    | 构建期收入发行目录、摘要随发行物固定的插件                         |
| installed 来源  | 用户数据根下、需要摘要授信的插件                                   |
| 平台贡献        | 公共插件 API 定义、由 core/host/app/cli/desktop 通用消费的贡献原语 |
| 扩展槽          | 某个插件拥有、供其他插件贡献实现的命名端口                         |
| surface         | 运行在隔离 realm 中、挂入 app 某个通用位置的插件 UI                |
| local-host      | 桌面壳在用户主机启动、只接受短期本地票据连接的 sidecar             |
| remote-host     | 网页 app 通过 TLS 连接、在服务器或用户自管主机运行的 agent 服务    |
| browser profile | 只提供浏览器安全能力的受限 profile，不等价于完整 Topos             |

“能力块”作为一种独立运行机制退役。迁移后它只可出现在历史文档中，不再出现在类型、控制面或
用户界面中。

## 3. 总体结构

```text
                build-time bundled catalog
                           │
<TOPOS_HOME>/plugins ──────┼──────► PluginDiscovery
                           │              │
                           │        parse + digest
                           │              │
                           └──────► trust policy
                                          │
                                   dependency graph
                                          │
                                   activate(registrar)
                                          │
         ┌────────────────────────────────┼─────────────────────────────────┐
         │                                │                                 │
   process/workspace                 session/run                      app surfaces
   lifecycle registry             contribution registry             isolated realms
         │                                │                                 │
  background/control            tools/events/interceptors         message capability proxy
```

host 与 CLI 只提供 `PluginRuntimeHost`：发现源、作用域事实、平台接缝和日志出口。插件目录如何解释、
依赖如何排序、贡献如何归属和撤销全部由共享插件运行时完成。

app 只认一个版本化 host endpoint。桌面壳负责启动 local-host 并把一次性连接信息交给 app；网页部署
从部署配置取得 remote-host endpoint。二者在 app 内必须经过同一个 client adapter，不能形成
“Tauri 插件 API / Web 插件 API”两套界面路径。

### 3.1 公共包与依赖方向

统一协议不继续塞进 core，也不让 app 与 Node runtime 共用影子类型。新增四个领域无关公共包：

| 包                       | 内容                                                                   | 允许依赖                                      |
| ------------------------ | ---------------------------------------------------------------------- | --------------------------------------------- |
| `@topos/plugin-contract` | manifest schema、id 编码、状态、控制与 surface wire 信封               | 无 Node、React、core 依赖                     |
| `@topos/plugin-node-api` | Node runtime 插件使用的 registrar 与平台能力纯类型                     | contract、core 公共类型；不得依赖 runtime     |
| `@topos/plugin-runtime`  | discovery、依赖图、activation transaction、scope/epoch、registrar 实现 | contract、node-api、core 的通用 extension API |
| `@topos/plugin-ui-api`   | 浏览器 surface bridge、MessagePort client、主题与 i18n token           | contract；无 React、Node、app 私有依赖        |

依赖图固定为：

```text
app ───────────────► plugin-contract + plugin-ui-api
host / cli ────────► core + plugin-contract + plugin-runtime
runtime plugin ────► plugin-node-api (+ owning plugin public API)
surface bundle ────► plugin-ui-api
plugin-runtime ────► plugin-node-api + core public extension API
core ──────────────► no concrete plugin, no plugin-runtime
```

`topos-desktop` 只实现通用 host 启动与 native capability transport。禁止 app 依赖 runtime/node-api，
禁止 plugin-ui-api 依赖 app，禁止 core 依赖任何具体插件或 Node loader。

### 3.2 物理所有权门禁

“不依赖具体插件”不是只删 import。迁移后的平台三包必须同时满足：

- **整包不可达**：任何带 `toposPlugin` manifest 的包从模块解析中移除后，core/host/app 的源码、测试、
  gallery、构建配置与类型检查仍可独立完成；Vitest alias 和 package metadata 也不得指向官方插件；
- **空目录可启动**：host 用空 catalog 启动，app 接收空 catalog 后只显示平台 shell，不出现插件路由、
  设置、命令、转录卡、后台 RPC 或占位代码；
- **产物不含领域字节**：平台构建产物不含由 manifest/迁移台账汇总出的插件 id、事件名、工具名、
  配置键、surface id 与领域错误码；通用 envelope 中的运行时数据不计入静态产物；
- **没有影子代码**：type-only import、re-export、wrapper、adapter、复制的 codec/type/reducer/renderer
  与只服务单一插件的中性命名 helper 都视为残留；
- **测试同样不反向固化**：平台包的行为测试只使用位于平台五包之外、无业务语义的 synthetic fixture
  plugin，不用官方插件 id 重新建立静态清单；官方插件契约测试住在各插件包，跨包验收与全能力夹具
  住在独立架构验收包。app gallery 只演示通用容器，具体 wiki/team/pet 等 gallery 随插件迁走。

四个公共 API 包不带 `toposPlugin` manifest，只定义身份无关的协议；它们不得包含官方插件 id、
领域类型或官方插件的默认行为。门禁保护集合不止五个顶层包，还包括这四个 API 包，以及从保护集合
生产代码、类型、构建脚本、package metadata 或发行 staging 可达/复制的全部 manifest-free workspace
代码与资产依赖；否则把插件 reducer 搬进 shared、把提示词/schema/文案搬进 shared-assets 就能绕过
检查。只有与平台运行时、构建和插件装配均不可达的纯素材包才豁免；`@topos/experts` 仍按仓库裁决是
第三方素材而非插件，但若未来被平台装配路径用作插件实现，同样失去豁免。

三包最终边界按下表验收，任何“为了内置插件方便”都不是例外：

| 平台包 | 唯一允许保留                                                                                         | 必须迁出                                                                                                     |
| ------ | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| core   | agent loop、通用事件/闭合投影操作信封、作用域、存储与 extension/slot 路由原语                        | 任一插件事件 payload、codec、闭合领域 kind、目录字段、projector、默认提示词/工具与兼容 switch                |
| host   | catalog/loader、授信、作用域激活、通用 registrar/control/surface 资源服务、平台接缝与迁移 saga 编排  | 任一插件配置解释、业务 RPC、后台作业、队列、provider wrapper、工具/提示词组装、兼容 projector 与领域迁移函数 |
| app    | host client、shell、通用 slot/iframe/broker、闭合 presentation atoms、通用 capability/effect handler | 任一插件页面、DTO/store/reducer/hook、路由/命令/设置条目、renderer、文案、localStorage 解释与插件窗口状态    |

“允许保留”一栏的实现如果读取某个官方 plugin id、事件名、配置键或只为一个插件存在，自动落入
“必须迁出”，不能靠放进 `platform/` 目录或改成中性文件名翻转所有权。

## 4. 静态清单

### 4.1 字段

所有插件统一使用 `toposPlugin`，旧的 `toposKernel` 在迁移结束后拒收。

```json
{
  "name": "@topos/plugin-wiki",
  "version": "0.0.1",
  "toposPlugin": {
    "protocol": "1.0",
    "runtime": { "entry": "dist/plugin.js" },
    "compat": {
      "entry": "dist/compat.js",
      "legacyEventVersions": ["1.x"],
      "ownedLegacyEventTypes": ["wiki.indexed", "wiki.updated"]
    },
    "migration": {
      "entry": "dist/migrate.js",
      "legacySources": [
        {
          "id": "legacy-wiki-config",
          "locator": "doc:config.json",
          "selectors": ["/topos/wiki"]
        },
        {
          "id": "legacy-wiki-preferences",
          "locator": "app-local:wiki.preferences",
          "selectors": [""]
        }
      ]
    },
    "config": { "schema": "config.schema.json", "schemaDigest": "sha256-...", "version": 1 },
    "capability": {
      "title": "知识库",
      "description": "维护工作区知识库及其结构化索引。",
      "icon": { "kind": "asset", "path": "assets/icon.svg" },
      "activation": "next-run",
      "defaultEnabled": true,
      "dependencies": [],
      "modelSlots": []
    },
    "declares": {
      "tools": [
        {
          "id": "wiki_init",
          "title": "初始化知识库",
          "icon": { "kind": "asset", "path": "assets/icon.svg" },
          "presentation": { "kind": "descriptor", "version": 1 }
        }
      ],
      "prompts": [{ "id": "wiki.guide", "order": 58 }],
      "controls": ["status", "list", "read"],
      "surfaces": [
        {
          "id": "wiki",
          "title": "知识库",
          "icon": { "kind": "asset", "path": "assets/icon.svg" },
          "slot": "route",
          "lifecycle": "runtime",
          "layout": "page",
          "entry": "ui/index.html"
        }
      ],
      "appActions": [
        {
          "id": "wiki.open",
          "placement": "command-palette",
          "title": "打开知识库",
          "action": { "kind": "open-surface", "surfaceId": "wiki" }
        }
      ],
      "events": [],
      "interceptors": [],
      "backgroundServices": [],
      "providedSlots": [],
      "consumedSlots": []
    }
  }
}
```

清单规则：

- 插件公开 id 仍取 npm `name`，不得再造第二个身份。需要进入路径或事件名时使用可逆、无碰撞的
  `pluginKey = "p_" + base64url(UTF8(packageName))`；禁止用字符替换式 sanitize。
- `capability.title`、`description`、`icon` 与 `activation` 是插件拥有的展示与生效语义。平台只
  投影和渲染通用字段，不得按插件 id 维护名称、说明、图标或“立即生效”白名单；即时生效插件可
  用 `activationDescription` 说明停用后的具体行为。
- 只有 `annotations` 与 `extensions.metadata` 是明确的语义惰性开放区，其中未知键可原样保留并
  忽略，且不得影响发现、权限、依赖、入口、贡献或运行行为。其他位置的未知字段无论 minor 高低
  一律标记 incompatible，且不得执行入口代码；主版本不同同样拒绝。minor 兼容只允许新增可选的
  开放区 metadata 或宿主已经认识的字段组合，不让旧宿主猜未知字段是否安全。
- 所有入口与资产路径必须位于包根内，不得有空段、`.`、`..`、反斜杠或绝对路径。
- `title`、`description` 用于目录展示，不用于授信说服；授信卡片以机器声明为主。
- installed 插件不得把自己声明为不可停用。`defaultEnabled` 对 installed 来源强制按 `false`
  解释；用户批准与用户启用是两次不同动作。
- bundled 插件的 `defaultEnabled` 与不可停用策略由构建目录签入，不接受运行时目录自报。
- 模型槽由插件声明完整的 `ModelBindingSlot` 数据；host 不再 import 插件常量。
- 每个 tool 声明带可本地化 title/icon 与 presentation mode，不再只是字符串。runtime 注册同 id 的执行器
  和纯 presentation materializer；新 extension 工具事件写入前内联封存通用 `uiPresentation`，冻结
  tool call/result 事件则保持 value bytes 不变并按 §15 两阶段追加 presentation receipt。app 的进行中
  状态从 catalog 的 owner/tool display descriptor 取名，历史行从事件快照取名，均不维护 tool-name map。
  core 自带的 read/write/exec/search 等平台工具通过同一 catalog 形状发布 platform-owned descriptor，
  不要求 app 另留第二张表；这不把插件 id 带回 core。
- 配置 JSON Schema 是清单指向的静态资产，加载代码前读取并校验摘要；`migration.entry` 是与
  `runtime.entry` 分离的受限纯迁移入口，`compat.entry` 是受限历史投影入口。二者可在行为插件 disabled
  时由授信策略独立执行，但不得动态替换 schema，也拿不到工具、网络、后台任务或 AppEffect。
- `compat.ownedLegacyEventTypes` 只能列精确事件名，不接受 glob/regex。catalog 在执行代码前验证同一
  legacy type 只有一个受信 owner，且不能占用 core 平台事件；冲突插件 incompatible。

### 4.2 声明不是实现

清单回答“准备注册什么”，`activate()` 回答“实际注册了什么”。运行时在激活前后对账：

- 实际多于声明：该项拒绝接纳，留下 `PLUGIN_UNDECLARED`；
- 声明多于实际：插件可加载，但状态为 degraded，并逐项说明缺失；
- 名称或形状冲突：冲突的贡献全部不接纳，不按目录顺序挑赢家；
- 安全关键项（拦截器、后台服务、原生能力）对账失败时，整个插件激活回滚。

## 5. 运行时入口与注册面

```ts
export interface ToposPluginModule {
  activate(registrar: PluginRegistrar): void | Promise<void>;
}

export interface PluginRegistrar {
  readonly plugin: PluginIdentity;
  readonly capability: CapabilityRegistration;
  readonly tools: ToolContributionRegistry;
  readonly prompts: PromptContributionRegistry;
  readonly events: PluginEventRegistry;
  readonly interceptors: RunInterceptorRegistry;
  readonly agents: AgentExtensionRegistry;
  readonly controls: PluginControlRegistry;
  readonly lifecycle: PluginLifecycleRegistry;
  readonly services: PluginServiceRegistry;
  readonly presentations: EventPresentationMaterializerRegistry;
  readonly appEffects: AppEffectRegistry;
  readonly diagnostics: DiagnosticContributionRegistry;
}
```

注册面只收**工厂和声明**，不直接交下层活对象。需要工作区、会话或运行事实的贡献必须注册到对应
生命周期：

```ts
registrar.lifecycle.onWorkspace((workspace) => Disposable | Promise<Disposable>);
registrar.lifecycle.onSession((session) => Disposable | Promise<Disposable>);
registrar.lifecycle.onRun((run) => RunContribution | Promise<RunContribution>);
```

`PluginRegistrar` 由 loader 按 plugin id 绑定。插件不能自报归属，也拿不到未绑定注册面。

### 5.1 为什么不交任意 service locator

任意 `resolve(string)` 会让插件绕过静态声明，重新把依赖变成运行时猜测。本设计只允许：

- 平台定义的、带类型与作用域的固定主机能力；
- 清单 `consumedSlots` 声明过的插件间扩展槽；
- 插件自己的命名空间存储与配置。

没声明、没提供或作用域向下引用都在激活前失败，不能返回 `undefined` 让插件自己兜底。

## 6. 作用域与生命周期

### 6.1 进程层

持有静态描述符、激活记录、插件依赖图、控制方法工厂、后台服务工厂、插件间服务定义和 UI 目录。
进程层不得持有具体工作区、会话或运行对象。

### 6.2 工作区层

打开工作区时，运行时按拓扑序建立每个已启用插件的 `WorkspacePluginContext`：

- 工作区级事件流只以受限端口暴露；
- `workspaceFs` 仍受同一沙箱策略；
- 插件配置落自己的命名空间；
- 提示词目录在这里求值，因此新启用插件对已开工作区的处理必须是“安全重建工作区上下文”或明确
  要求重开，不得静默漏装。

### 6.3 会话层与运行层

会话层注册会话投影、会话状态和需要恢复的插件事实；运行层注册工具、拦截器、AgentExtension、
模型端口和中止处理。每次运行的工具表仍由 `AgentConfig` 明确给出，禁止退化为进程级全局工具表。

运行附件分成两个明确阶段：`attach(context)` 只能基于当时的运行事实变换配置并登记资源；组合根完成
最终 `AgentConfig` 与 Agent 后，必须在模型请求开始前经通用 `PluginRunAttachment.ready(agent, config)`
通知每个附件。`ready` 按附件顺序执行，任一步失败都 fail closed，并逆序释放已经建立的全部附件；
正常结束、中止、`ready` 失败和并发 `close()` 共用同一个终结 Promise，不能双重释放，也不能在真实释放
完成前返回。组合根只调用这条通用生命周期，不得为 Work 或其他插件保留专用 ready/fallback。

运行物化只接收领域无关事实：`PluginRunContext.model` 描述当前主模型已知属性，
`PluginRunContext.policy` 描述宿主明确选择的运行策略。插件只能把这些事实翻译到自己的配置命名空间；
组合根不得替 Context、Memory 或其他 owner 构造私有配置。动态提示词标志由声明该标志的 owner 在同一次
materialization 中与配置原子返回，runtime 校验声明、owner 与 generation 后再交给组合根合并。插件声明
不得占用组合根既有的静态保留标志；冲突必须在模型请求前以稳定错误 fail closed，不能依赖对象展开顺序
决定赢家。工作区打开时为保持其余插件可用，可以只从目录与快照中排除冲突 owner；但未接纳的名字不得
写入 retained owner 表或工作区快照。运行阶段必须按当前 generation 重新严格校验，因此撤销冲突 owner 后
下一轮可以恢复，不能要求重启宿主。

平台给 context 和 capability handle 都附加 `{scopeId, epoch}`。调用方每次使用句柄时由宿主验证
epoch；作用域关闭先递增 epoch，再运行 disposer，因此迟到回调只能得到稳定的 `SCOPE_EXPIRED`。
这保证的是**失效引用不能继续行使平台能力**，不是同进程 JS 内存隔离。bundled 插件不得把下层
context 存入模块全局，由 ESLint 规则、源码扫描和“关闭作用域后触发迟到回调”的契约用例守住。

### 6.4 停用与撤销

停用按以下顺序执行，并以一份状态机记录：

1. 标记 `draining`，拒绝新运行取得插件贡献；
2. 从 app 目录撤下 surface，阻止新控制调用；
3. 停止未开始的后台作业，向可中止工作传播运行级中止；
4. 等待已登记 disposer 收场；无法判断结果的外部副作用记为 `outcome-unknown`；
5. 按 run → session → workspace → process 逆序释放；
6. 摘除注册表项并标记 `disabled`；
7. 撤销授信时再删除信任记录，但不删除插件数据。

ESM 顶层模块无法从进程模块表卸载，这一事实不伪装解决；可撤销的是它注册的所有能力与活资源。
需要彻底清除顶层副作用时，状态明确提示重启。

draining 有部署策略给出的硬 deadline。开始 draining 时，host 先递增插件 generation，使所有旧工具、
控制、surface 与 native 句柄立即失效；注册表的可见性切换在 host 内原子完成。app iframe 的卸载是
最终一致的，网络断开时可能短暂显示旧画面，但任何迟到调用都会被 host 拒绝。deadline 到期仍有：

- 未退出子进程：强制终止并记录退出结果；
- 未完成后台作业：标记 `outcome-unknown`，不得伪装取消成功；
- 未返回 disposer：状态转为 `disabled-with-leaks`，提示需要重启；
- 无法安全终止的外部副作用：保留诊断与恢复指引。

## 7. 平台贡献原语

平台提供下列稳定原语。契约与注册面放在 §3.1 的公共插件 API 包中，core/host/app/cli/desktop 按
职责消费，但不得含具体插件 id。

| 原语                          | 声明所有者          | 运行消费者                       | 撤销要求                                                                  |
| ----------------------------- | ------------------- | -------------------------------- | ------------------------------------------------------------------------- |
| tool extension                | 插件                | run 装配                         | 下一运行消失，在途调用按运行收场                                          |
| prompt directory              | 插件                | workspace 装配                   | 重建工作区上下文后消失                                                    |
| model-visible event           | 插件                | core generic replay              | 每个事件写入时携带已封存 projection operation/none；历史不依赖插件在线    |
| run interceptor               | 插件                | run interceptor chain            | 下一请求前消失，不拆正在执行的链                                          |
| agent extension               | 插件                | run lifecycle                    | dispose 必须结清插件资源                                                  |
| control method                | 插件                | 通用 `plugin.call` 路由          | 停用后返回稳定 unavailable 码                                             |
| background service            | 插件                | process/workspace lifecycle      | 必须提供 stop，且健康状态可观察                                           |
| model slot                    | 静态清单            | host model binding               | 未绑定时插件 degraded，不装对应贡献                                       |
| presentation materializer     | 插件 runtime/compat | 事件写入或追加 receipt           | app 只渲染闭合 descriptor 或通用 surface-instance；未知版本降级           |
| runtime surface               | 静态清单            | app surface host                 | 停用立即卸载 iframe 与消息端口                                            |
| management surface            | 静态清单            | app surface host                 | trusted + compatible 时可用，不依赖行为 activation；只拿配置恢复桥        |
| app action descriptor         | 静态清单            | app 通用 action registry         | 只允许打开 surface 或调用声明过的 control                                 |
| app effect                    | host 侧插件         | 连接作用域 AppEffectPort         | generation 失效后拒绝；持久状态可重放                                     |
| diagnostic target             | 插件                | 通用诊断导出                     | 失败只影响本目标并留原因                                                  |
| CLI command                   | 插件                | CLI 通用命令目录                 | 只从已启用且已注册贡献生成 argv/help/分派；停用后立即消失                 |
| legacy CLI compatibility      | 静态 alias + 插件   | CLI 可选兼容 overlay             | 静态声明只认领命令；行为随 owner generation 激活与撤销                    |
| plugin service/slot           | 提供方插件          | 消费方插件                       | 提供方先启后停，按依赖逆序释放                                            |
| process supervisor capability | host 组合根         | MCP/external-agent/pet companion | scope 结束按句柄终止；stdio、信号、健康与取消身份无关；不复用 exec.runner |

同一插件的多个贡献需要共享进程状态时，不新增“插件全局资源表”，也不把实例塞进配置口袋：一次
`activate()` 就是该 generation 的实例边界，插件在激活闭包里创建唯一的惰性运行时，后台服务负责
启动与停止，tool/run/control 贡献只闭包引用它。平台向后台服务与控制面提供同一套领域无关的
`PluginAgentAccess`、工作区、模型、存储和 extension-slot 端口；generation 撤销后整组闭包一起失效。
这既避免 Host 持有插件管理器，也避免三个贡献各造一份状态。

后台服务启停只消费“当前启用的插件 id 集合”，不认识 capability key。能力状态仍由目录、依赖和用户
偏好唯一计算；组合根在开放监听前及每次 capability 切换后把结果投影成插件 id 集合。停用先等待该
插件所有后台 handle 的异步 `close()` 完成，再返回控制回执；进程收场复用同一份幂等 Promise，确保
插件撤销和数据根清理不会越过仍在飞的 disposer。

平台原语集合可以演进，但**新增插件不得通过扩大原语集合落地**。评审必须先回答“为什么现有原语
表达不了”，不能因为组合根里写一条 import 更快就开新旁路。

旧 CLI 兼容是可选 overlay，不是平台 `run` 的替代实现。manifest 只声明 inert alias：协议版本、顶层
命令、`--` 前精确 raw token 的触发选项与退役版本；它不声明也不加载独立 executable entry。真正的
`claim/execute` 只能由同一 owner 的正常 `runtime.entry` 激活并注册，调用前后都复验精确
`{id, version, generation}` 与贡献记录。owner disabled、failed、blocked、revoked 或协议不兼容时，
显式 alias 只返回 unavailable，动态 claim 不参与；静态 alias 重叠则在任何 owner 激活前整体拒绝。
零插件或零 alias 时，平台原生 `run` 仍完整工作，因此该 overlay 走“零插件完整平台职责”分支，绝不
引入默认 provider 或具体插件回退。

新增原语还必须通过“非插件性”审查：零插件时仍是完整平台职责，或已有两个独立真实生产消费者；
测试 fixture 不算消费者。`appearance` 属于 app 自身的用户主题引擎，notification 属于浏览器/操作
系统能力；宠物窗口、宠物动作、团队状态、MCP 配置等领域概念不满足，必须留在插件
surface/runtime/companion executable 内。桌宠原生窗口不作为 desktop/app 平台原语；app 与 AppEffect
contract 不得出现“辅助窗口/宠物窗口”effect kind 或状态机，具体迁移见 §13。

这条不是只审新增 API。迁移收口时对所有保留的 platform/shared 导出重新做同一证明；已有代码、
历史命名或“以后可能有第二个消费者”都不构成豁免。当前只有一个真实消费者的 `externalAgentsSlot`
一类出口必须迁入 owning manifest package，不能原样留在 `@topos/ui`。

## 8. 插件间扩展槽

core 不应重新认识 `WorkExecutor`、`ConnectorProvider`、`McpConnectorProvider` 等插件领域类型。
这些类型由拥有概念的插件导出，并通过通用槽协议注册：

```ts
// @topos/plugin-work/api
export const WORK_EXECUTOR_SLOT = definePluginSlot<WorkExecutorContribution>({
  id: '@topos/plugin-work.executors',
  scope: 'workspace',
  cardinality: 'many',
});
```

`@topos/plugin-work` 在清单声明 `providedSlots`；team、subagent、workflow、external-agent 在清单声明
依赖与 `consumedSlots`，激活时向该槽贡献。通用运行时负责：

- 依赖拓扑；
- 槽是否存在与版本是否兼容；
- 贡献归属；
- 冲突和基数；
- 作用域一致；
- 提供方停用前先停消费方；
- disposer 逆序执行。

host 不再用 wrapper 临时给 `KernelPluginRegistry` 增加 connector 方法。

## 9. 发现、目录与授信

### 9.1 bundled 目录

构建工具扫描工作区包的 `toposPlugin` 字段，解析依赖闭包，生成不可手改的
`plugin-catalog.json`，并复制插件包、浏览器产物、提示词、资产及运行时依赖。目录至少记录：

- 包名、版本、内容摘要；
- runtime 与 surface 入口；
- 部署目标（CLI、desktop 或二者）；
- bundled 信任标记；
- 原生能力允许表；
- 依赖闭包摘要。

构建工具只按清单与依赖图工作，不维护插件包名数组。生成目录是发行产物，不是第三份人工真相。

“随哪一个产品分发”不允许由插件自报，也不能从 host 的 `dependencies` 偶然推导。仓库新增唯一的
发布策略输入 `distribution/topos-plugin-bundles.json`，只记录：

- 产品 profile（CLI、desktop）选择的插件包；
- bundled trust、是否可停用、native capability allowlist；
- 每个 profile 的必要插件依赖闭包约束。

这是发行物选择与安全政策，不复制工具、提示词、surface、模型槽或运行依赖事实；这些仍只来自插件
manifest。新增 installed 插件不改此文件；把一个插件加入官方发行物只改这一份策略输入。catalog
生成器从策略列出的 workspace package 起步，读取 manifest 计算闭包；`@topos/host` 删除插件依赖后，
桌面打包也不得再从 host 的 `package.json` 依赖闭包猜 bundled 集合。

发行生成器还从迁移 ledger 与受信既有插件 manifest 生成签名
`legacy-ownership-catalog.json`，覆盖全部冻结 v1 event type、裸 legacy tool id、owner package、compat/
presentation digest/version 与 platform tool owner。它位于 `plugin-catalog/compat/`，不是 core/host/app
源码表，也不是人工第二白名单；生成输入缺行或签名不匹配即构建失败。fresh profile 在发现任何
installed 插件前先验证并导入这些 claims。

### 9.2 发行物物理边界

每个产品产物必须切成两个可枚举、不可重叠的根：

```text
product/
  platform/          # app/core/host/cli/desktop 代码、sidecar binary、d.ts、map、metadata
  plugin-catalog/    # catalog.json + packages/<pluginKey>/<digest>/**
```

macOS/Windows 实际安装包 MAY 改外层路径，但 catalog payload 必须是 platform root 的独立兄弟资源根，
路径由打包规范固定。唯一领域字节扫描例外是这个**精确 plugin-catalog root**；不能按“catalog 数据”内容
标签或某个任意目录豁免。`src-tauri/sidecar/` 只准放平台 sidecar binary，不得放插件 JS/资产。

bundler 必须把所有 manifest-bearing 包及其插件私有依赖标为 external，host/CLI 只从 catalog root 的
文件入口动态加载；不得把插件吸进 host chunk、app assets、platform `node_modules`、source map、d.ts
或 desktop 壳资源。最终包验证按 catalog 摘要枚举每个插件字节，断言它只存在于 plugin-catalog root；
platform root 和各平台包 build artifact 全量扫描不得含插件实现。loader 也拒绝 catalog root 之外的
bundled 入口。

### 9.3 installed 目录

继续从 `<TOPOS_HOME>/plugins/` 发现。与 bundled 同 id 时：

- 缺省拒绝 installed 覆盖 bundled；
- 开发模式显式允许覆盖时必须显示来源与摘要，且仍走授信；
- 不能靠目录枚举顺序决定赢家。

### 9.4 授信与启用分离

- 授信：允许代码被加载；installed 插件内容摘要变化即失效。
- 启用：允许其贡献进入运行与界面；可以反复切换。
- bundled 插件随发行物受信，但仍可按 capability 策略停用。
- installed 插件批准后仍保持 disabled，必须由用户明确启用。

现有“能力块缺省全开 / 内核插件批准即加载”的两套产品语义在这里合并。

## 10. host 的通用装配

host 最终只保留一条按插件无关的流水线：

```text
discover → parse → digest → trust → resolve dependencies → activate process scope
        → open workspace scope → open session scope → compose run contributions
```

以下中央表与具名分支退役：

- `CAPABILITY_BLOCKS`；
- `HOST_PROMPT_DIRS` 中逐插件条目；
- `runAgentExtensionsFor()` 的插件数组；
- `builtinControls`；
- `run-wiring.ts` 中插件专属 facts、extensions、flags 与 tool 列表；
- host 对具体 connector/provider 包的 wrapper；
- `control.ts` 中插件专属 RPC 方法。

能力清单、模型槽和依赖状态由插件目录投影。提示词启用标志由运行时按 plugin id 统一生成，插件
无需让 host 手工调用 `xxxPromptFlags()`。

## 11. 通用控制面

插件控制面使用固定方法族，不把每个插件方法加入 host 路由：

```text
plugin.list
plugin.enable
plugin.disable
plugin.approve
plugin.revoke
plugin.remove
plugin.call        { pluginId, method, params }
plugin.subscribe   { pluginId, topic, cursor? }
```

`plugin.call` 的服务端路由由按插件绑定的 `PluginControlRegistry` 提供。规则：

- 方法名必须在静态清单声明；
- 参数与结果必须经过插件注册的 schema 校验；
- 调用身份从已鉴权连接取得，不接受客户端自报 plugin id 归属；
- 插件只能访问自己的配置与声明过的能力；
- 停用、draining、依赖缺失分别返回稳定错误码；
- 订阅带有界游标、背压与取消，不允许插件持有裸 WebSocket。

订阅平台的静态基础与 broker 实现分层：manifest 以 `declares.topics` 列出非空、
不重复的主题标识；受信 Node 入口以 `topos.platform-topic.v1` 贡献按游标交付的
`AsyncIterable`，可显式申请用户作用域。激活事务对 `topic:<id>` 执行声明/注册对账。
Host broker 把每条连接绑定到 owner generation，游标上限为 512 字节、单条物化后的 payload
上限为 1 MiB；每个订阅最多允许 16 条未确认投递，生产者结束后也必须等尾部 ACK 才发送
`completed`。取消、连接关闭与 generation drain 都会中止来源、至多调用一次 iterator `return()`
并清账；无 `dataScope` 的主题不打开用户作用域，只有显式 `user` 才等待 canonical scope。
App bridge 串行执行 listener，成功后才 ACK，并校验 owner、topic、generation 与连续 delivery id；
调用方每次订阅都从 `plugin.list` 动态发现唯一 active/degraded owner，owner 换代后受控重试，只有
真实 Host 连接关闭才上报断连。

app 不再为 wiki、automation、team、MCP 等各建一套 host command 文件。

Memory 控制方法已按这条边界由插件注册，App 只经目录发现所有者并调用 `plugin.call`，Host 不再保留
`memory.*` 专用路由。Workflow 的 `list/show` 命令同理由插件声明 `cli-command` 贡献，CLI 只负责通用
argv/help/分派；这两项只关闭各自的控制面与命令面，不代表对应插件的运行装配、投影或界面已迁完。

### 11.1 Workflow 工作区脚手架 UX 基线

`S-WORKFLOW-CLI-01` 是 2026-10-05 归档的 UX 初稿 v1，状态为待确认，作为后续实现的对照，不表示
实现已经完成，也未宣称用户确认。可编辑源文件为
[`assets/workflow-cli-scaffold-v1.html`](./assets/workflow-cli-scaffold-v1.html)，渲染脚本为
[`assets/render-workflow-cli-scaffold.mjs`](./assets/render-workflow-cli-scaffold.mjs)。从仓库根目录使用 App
工作区已安装的 Playwright 可复现三张初稿：

```bash
PLAYWRIGHT_MODULE="$(pwd)/packages/topos-app/node_modules/playwright" \
  node openspec/changes/topos-unified-plugin-boundary/assets/render-workflow-cli-scaffold.mjs
```

本片只收敛 `topos init` 已有输出结构里的脚手架清单，不新增终端文案：首次初始化继续列出两个 Agent 和
一个团队，停止新建插件 owner 无法发现的扁平文件 `workflows/look-first.md`；重复执行继续只显示配置
路径和下一步，不重新列样例。既有工作区中的 workflow 字节不删除、不覆盖。本片只归档 UX 基线，
不提前完成后续实现裁决。

| 视口             | 初稿                                                                            | 验收重点                                              |
| ---------------- | ------------------------------------------------------------------------------- | ----------------------------------------------------- |
| 亮色桌面         | ![Workflow CLI 脚手架亮色初稿](./assets/ux-workflow-cli-scaffold-v1-light.png)  | 首次清单只含两个 Agent 与一个团队；重复执行无新增清单 |
| 暗色桌面         | ![Workflow CLI 脚手架暗色初稿](./assets/ux-workflow-cli-scaffold-v1-dark.png)   | 使用真实主题 token，信息层级与亮色一致                |
| 390px 窄屏终端页 | ![Workflow CLI 脚手架窄屏初稿](./assets/ux-workflow-cli-scaffold-v1-narrow.png) | 内容单列、无横向溢出，终端输出字节结构不变            |

## 12. app surface

### 12.1 主 realm 动态 import：只给内置插件，按完全信任对待

> **修订（2026-10-13，§23.30 裁决）**：本节原标题「为什么不用主 realm 动态 import」、原结论「一律改用独立
> realm」已被 §23.30 部分撤销。下文第一段保留为原始论证，结论以本节末尾与 §23.30 为准。

当前运行时 UI 只是把插件 JS `import()` 到 app 同一个 realm。它既没有正式 surface 注册协议，也让
插件拿到 `window`、`document` 和应用全部内存。继续沿用这条路，会在“零侵入”与“权限边界”之间
二选一。本设计不接受伪隔离，因此改用真正独立 realm。

修订后的结论：**不接受伪隔离**这一条不变，变的是适用范围。主 realm 动态 import（`execution: 'embedded'`）
**不提供任何隔离**，因此只对与 App 同等信任的代码开放——即随应用发布的 bundled 插件（§23.2 之后这是唯一来源）；
它要的是「正式 surface 注册协议」与「零侵入」，不再假装有权限边界。凡需要权限边界的场合（非内置来源，或内置插件
里需要独立故障域的转录卡、输入区附加、会话浮层）仍走 §12.3 的独立 realm。

### 12.2 surface 清单

稳定 slot 首期覆盖现有插件所需位置：

- `route`：一级或二级页面；
- `settings`：设置页分区；
- `transcript-card`：插件事件的专用呈现；
- `composer-addon`：输入区附属交互；
- `conversation-overlay`：当前会话的工作栏观察入口与模态工作面，不替换会话正文。
- `conversation-inspector`：会话检视列「任务监控」页签里的一个分区（G5 裁决，2026-10-08，见 §23.7）。
  只允许 `lifecycle: runtime` + `layout: inline`，且必须声明非负整数 `order`（升序；App 自带而尚未迁移
  的分区占 100 / 200 / 300）与 `visibleWhen: always | when-active`；其它槽声明这两格即拒绝。标题行与
  计数由 App 在 iframe 外绘制；计数、主体高度与「有无内容」由界面经 `surface.report` 上报。界面可经
  `topic.subscribe` 订阅**本插件**清单 `topics` 内的主题：身份取签发会话时的插件，未声明或目录未给出
  主题清单一律拒绝（fail-closed），宿主再按插件所有权核一次；端口关闭或界面撤销即关掉全部订阅；
  宿主一侧结束订阅时推一次 `resync` 并续订。两个分区之间的关系（如「有团队时任务行交给团队分区」）
  不由平台裁决，平台只提供分区自报 inactive。
  **补（硬切 C6-7，2026-10-09，§23.22）**：分区可在 `surface.report` 里报 `absorbsActivity: true`——可见时
  App 自带的「任务」分区让出该分区 owner 及其依赖插件的活动行（依赖方向取平台插件依赖图，与无依赖关系的插件
  无关）；分区经 `conversation.reveal { key }` 把转录滚到**本插件自己**的那张键控卡。
- `transcript-card` 的**实时卡实例**（硬切 C6-6，2026-10-09，§23.22）：命名空间键控帧可带
  `display.instance { surface, group?, payload }`（只活在实时帧上，封存拒收，载荷 ≤ 64 KiB）；App 把连着的
  同 owner 同界面同组键实例收成一组，交给该 owner 声明的 `transcript-card` 界面画（`topos.surface.instances`
  整组推送 / `client.onInstances`），身份仍是 (owner, key)，别家同键替换不了；平台只画载入中、未能加载、
  所属插件已停用三态，后两态落到帧随附的描述符通用卡。

需要占主工作区的页面仍是 `route`，使用 app 自身会话页也在使用的 `layout: workspace`，不另造
单消费者 workbench slot。`conversation-overlay` 不是为具体插件命名的临时口子：它表达“依附当前
会话、由工作栏触发、在隔离模态容器中观察、关闭后回到原会话”的稳定交互语义；首个消费者是
trajectory，后续诊断器、会话审计器不需要修改 app 即可复用。desktop-pet 的应用内形态仍使用
`composer-addon`，独立原生窗口也不得借此槽回流 app。首版 slot 的真实消费者至少为：route（team/wiki/automation/external-agent）、settings
（memory/MCP/theme/pet 等）、transcript-card（work/team/subagent/artifact 等）、composer-addon
（skill picker 与 desktop-pet）、conversation-overlay（trajectory）。

每个 surface 静态声明 `id/title/icon/slot/layout/entry/lifecycle`。`lifecycle` 只有：

- `runtime`：要求插件 active；停用时撤销，适用于 route/transcript-card/composer-addon/
  conversation-overlay；
- `management`：要求包已受信、协议兼容且 surface 摘要有效，但不要求行为 `activate()`；仅允许
  `settings` slot，用于 disabled、migration-pending、配置不完整或 runtime unavailable 时修复配置。

app 根据目录渲染通用导航和容器，不认识插件 id。新增 slot/lifecycle 是平台变化，新增使用现有
slot 的 surface 不是。approval-required、摘要失信、协议 incompatible 或 revoked 状态不得执行任何
surface JS，只显示 app 根据静态 manifest 生成的通用状态页。即使 management surface 崩溃，app 仍
提供只读 schema 说明和通用 JSON Schema 配置恢复编辑器；它只能按 schema CRUD，不解释插件字段。

命令面板、输入区斜杠入口和插件设置入口不再由 app 写死。manifest 可声明 `appActions`，placement
首期只允许 `command-palette`、`composer-slash`、`settings-index`；action 只允许打开已声明 surface、
导航到不透明句柄或调用本插件已声明 control。app 只排序和执行 descriptor，不加载插件回调。需要
搜索、表单或预览等复杂交互时，action 打开对应 surface；例如技能选择器由 skill 插件的
`composer-addon` surface 完成，而不是把 slash-picker reducer 留在 app。

### 12.3 隔离与消息能力

> **修订（2026-10-13，§23.30 裁决）**：下列条款约束 `execution: 'isolated'`（缺省执行域）。`embedded` 不在
> iframe 里运行，下列「隔离」条款对它**不成立**：它只与 isolated 共用请求 schema、owner/session 校验与生命周期，
> 而这些校验在同 realm 下只是 API 约定，不是安全边界（见 §23.30）。

- 每个 isolated surface 在 `<iframe sandbox="allow-scripts">` 中运行；首期不得加入 `allow-same-origin`、
  `allow-forms`、`allow-popups`、`allow-top-navigation` 或 `allow-downloads`；
- 因 sandbox 后 origin 为 opaque，首帧只用 `event.source + session nonce` 验证，并立即转交独占
  `MessagePort`；握手完成后关闭全局 `message` 监听，不能用 `event.origin` 冒充身份；
- 插件浏览器产物自行打包依赖，不共享主页面 React 实例；
- app 与 surface 只通过版本化 `postMessage` 信封通信；
- app 生成一次性 surface session，绑定 plugin id、surface id 与允许的能力；
- runtime surface 只能调用 `plugin.call`、订阅自己的 topic、请求声明过的 app/native 能力；management
  surface 只取得 `config.read/validate/patch`、`secret.set/clear/status`、`modelBinding.read/write`、
  `migration.status`、主题令牌与
  自身错误上报，不能调用 runtime control、topic、工具、网络、AppEffect 或 native capability；
- 所有消息有大小上限、并发上限、超时、取消和 schema 校验；
- surface 崩溃只卸载自己，显示通用失败态，不影响主应用。

### 12.4 通用呈现

每个需要进入 transcript 的新命名空间 extension 事件在**写入时**内联封存 `uiPresentation`；冻结 v1
事件不改 payload，按 §15 的两阶段管线追加同等 presentation materialization receipt。两条路径产出
同一个闭合判定：

- `{kind:'descriptor', descriptor}`：只含平台固有原子 text、status、code、table、image/blob handle、
  diff、timestamp、action handle；
- `{kind:'surface-instance', surfaceId, schemaVersion, payloadRef, fallback}`：`surfaceId` 必须指向同一
  插件声明的 runtime `transcript-card`；`payloadRef` 是已落盘的内联数据摘要或 BlobStore 内容引用，
  `fallback` 必须是闭合 descriptor；
- `{kind:'none'}`：明确不进入 transcript。

不得携带 React component、HTML、脚本、CSS 或插件 renderer。host 重放 surface-instance 时校验事件
所有者、surface 声明、payload digest 与当前插件 generation，签发不可伪造、只读、绑定
`{pluginId,surfaceId,sessionId,eventSeq,payloadDigest,generation,connectionEpoch}` 的
`PresentationInstanceHandle`。app 只把 handle 交给对应 iframe；surface 通过通用
`presentation.read(handle)` 读取自己的 payload/blob handles，不能请求别的事件或插件。app transcript
只分派 descriptor/surface-instance/none 三种，不按事件名分支。

插件 disabled、unavailable、未安装、surface 崩溃或版本不兼容时，app 渲染事件中封存的 fallback，
不执行插件代码。旧事件由插件 `compat.entry` 追加 `presentation.materialized` receipt，身份与冲突规则
同 §15.1；完成迁移前可显示通用原始事件行，但行为等价验收要求所有既有 transcript 分支均已物化，
不得把旧 app switch 留作永久兼容层。

### 12.5 UX 前置门禁

surface host 实现采用以下事前初稿。两张图均为 **UX 初稿 v1、2026-09-30、待实现对照**；
用户没有要求逐图确认，因此不得标成“用户已确认”。可编辑源是同目录同名 HTML，PNG 为
Playwright 在标注尺寸下的确定性渲染，不包含真实插件数据、凭据或私人路径。

![S-APP-01 插件通用界面容器](assets/plugin-surface-host-v1.png)

![S-APP-02 route、转录与输入区界面槽](assets/plugin-surface-slots-v1.png)

![S-APP-03 模型用途由插件目录提供](assets/model-purpose-catalog-v1.svg)

`conversation-overlay` 复用轨迹插件已经归档的 **S13 v11** 与 **S17 v17**，本次只把入口来源和
执行域改成通用 manifest surface，不改变按钮顺序、文案、模态层级、尺寸、焦点或动效：

![S-APP-04 会话观察面入口与模态容器（复用 S13 v11）](../topos-trajectory-plugin/assets/trajectory-dialog-v11-light.png)

![S-APP-05 会话工作栏紧凑工具组（复用 S17 v17）](../topos-trajectory-plugin/assets/trajectory-workbar-tools-v17-light.png)

两张图状态为 **既有 UX 初稿复用、2026-10-01、待实现对照**；原设计源分别为
`topos-trajectory-plugin/assets/trajectory-dialog-v11.html` 与
`topos-trajectory-plugin/assets/trajectory-workbar-tools-v17.html`。本轮没有新增可见交互，差异仅为：
App 从 catalog 枚举同槽 surface、统一渲染入口与 iframe 模态容器；插件通过受控 bridge 读取当前
会话句柄并调用自己声明的控制面。未声明、未激活、断连或回放口不可用时不显示入口。

屏幕职责：

- `S-APP-01`：插件列表、management settings、批准态、surface 崩溃、暗色与窄窗口；
- `S-APP-03`：模型表单保持现有布局；core 内置用途由 App 通用模型中心提供，扩展用途的名称与
  缺省输入/输出模态从插件 manifest 的模型槽要求投影。插件不可用时保留已有配置，名称统一降级为
  “扩展用途”，不把用途键或包名暴露给用户；App 不渲染插件专用参数字段。
- `S-APP-02`：`route` 的 workspace layout 正常态，以及加载、停用、历史降级
  `transcript-card` 与 `composer-addon`；
- `S-APP-04/05`：`conversation-overlay` 的入口、打开、关闭、焦点返回和工作栏排序；App 只按
  surface slot/priority 渲染，不检查插件 id，不 import 插件组件；
- `settings` 在详情区内打开，不以弹窗打断；窄窗口先显示单列插件列表，选择后进入详情，标题栏
  保留“返回插件”；`route` 从通用导航/action 进入，标题栏同样保留返回路径；
- 插件失败只替换自己的 surface。主导航、其他插件和用户尚未提交的本地输入保持可用；“重新加载”
  获取新 session/MessagePort，不复用旧句柄；停用页只允许重新启用或返回，不执行 runtime surface；
- approval-required 先显示静态 manifest 权限，再允许“确认并启用”或“暂不启用”；确认前不执行插件 JS；
- 正常/启用是缺省，不重复摆成功胶囊。只有需要配置、失败、停用等偏离缺省的状态显示文字和形状，
  颜色仅作第三重提示；状态判据只读 host 权威枚举；
- 转录维持三档密度：结果正文是结论层，插件动作是低对比动作层，原始证据按需读取；surface 不可用
  时显示事件已封存 fallback，不把证据层冒充结果；同一份内容同一时刻只出现一次；
- surface 切换三帧：`0` 保持旧容器与导航，`1` 内容区换为结构化占位或不可操作状态，`2` 新 surface
  在 180ms 内淡入；不改变容器尺寸、不做位移。`prefers-reduced-motion` 下直接从 `0` 切到 `2`，
  skeleton 不闪动；
- 键盘顺序为导航入口 → 列表行 → 启停/状态动作 → surface；iframe 获焦后 `Escape` 不劫持插件输入，
  app 提供的显式“返回插件”始终在 iframe 外；焦点环不得被 surface 容器裁切；
- 断连时 surface 变为不可操作但可解释的 degraded 状态，保留本地输入；重连后重新取 catalog generation、
  session URL 与句柄，旧端口一律拒绝。

验收映射：

| 场景                       | 屏幕            | 亮/暗 | 宽/窄 | 键盘与长文本                                           |
| -------------------------- | --------------- | ----- | ----- | ------------------------------------------------------ |
| 插件发现、列表、设置与启停 | S-APP-01 主屏   | 亮    | 宽    | 列表行可聚焦；说明最多两行，超出省略并保留可访问名称   |
| 批准与权限范围             | S-APP-01 右下   | 亮    | 窄卡  | 主操作在权限清单后；取消不改变启用状态                 |
| surface 崩溃与重载         | S-APP-01 左下   | 暗    | 宽卡  | 问题、影响、恢复动作均可聚焦读取                       |
| route 正常与返回           | S-APP-02 主屏   | 亮    | 宽    | 返回控件位于 iframe 外，长标题换行但不挤掉动作         |
| 加载、停用与减少动态效果   | S-APP-02 左二卡 | 亮    | 窄卡  | 无旋转器；减少动态效果即时切换                         |
| 历史 fallback 与输入保留   | S-APP-02 右二卡 | 亮    | 窄卡  | fallback 可读；断连不清空 composer 文本                |
| 会话观察面入口与打开       | S-APP-04/05     | 亮/暗 | 宽/窄 | 图标按钮可聚焦；关闭后焦点回入口；长标题不挤掉关闭动作 |

初稿覆盖原门禁要求：

- route（含 workspace layout）surface 的加载、正常、失败、停用四态；
- 插件请求额外 app/native 能力的确认态；
- surface 崩溃与重载；
- 减少动态效果版本；
- 窄窗与三档信息密度。

迁移后的插件页面内容与现有产品信息架构保持行为等价；这两张图定义的是通用容器与降级，不授权
顺手重做各插件业务页面。实现完成后还需在亮/暗主题、1440px 与 390px 窗口各做一次对照验收。

#### 12.5.1 Skill route surface 迁移基线

Skill 整页迁入隔离 surface 时**不重做视觉与信息架构**。以下两张图是 `topos-skill-catalog-refresh`
已确认方案的复用副本，作为本 change 的事前迁移基线：**S-SKILL-01，v1，2026-10-01，
已确认（复用既有已确认设计）**。设计源为
`openspec/changes/topos-skill-catalog-refresh/assets/draft.html`；本处 PNG 只固定亮/暗主题对照，
不包含真实用户数据、凭据或私人路径。

![S-SKILL-01 亮色：Skill route surface 保持既有目录布局](assets/ux-skill-surface-parity-v1-light.png)

![S-SKILL-01 暗色：Skill route surface 保持既有目录布局](assets/ux-skill-surface-parity-v1-dark.png)

2026-10-12 的真实桌面截图显示，迁移实现没有兑现 S-SKILL-01 已经写明的主题令牌约定：宿主处于
亮色时，surface 按系统媒体查询刷成暗色；宿主 route 正文已经给出页边距，surface 又加一圈
padding。以下局部修订只固定宿主接缝，继续复用 S-SKILL-01 已确认的四列目录，不改变技能操作或
信息密度：**S-SKILL-02，v2，2026-10-12，UX 初稿，待确认**。可编辑源为
`assets/skill-surface-alignment-v2.html`，亮暗两张图直接引用产品 `tokens.css` 渲染。

![S-SKILL-02 亮色：宿主与 Skill surface 共用工作面和左边界](assets/ux-skill-surface-alignment-v2-light.png)

![S-SKILL-02 暗色：由宿主外观令牌决定整页档位](assets/ux-skill-surface-alignment-v2-dark.png)

S-SKILL-02 约定：route 标题继续由宿主绘制；surface 根透明且不另加页面级 padding；首次渲染前
读取 `appearance.tokens`，同步文档根与 Ant Design 主题；读取失败退回亮色，不猜系统设置。加载、
空态、失败态、详情和安装弹层均使用同一外观接缝。本修订不授权改变 S-SKILL-01 的四列、两列、
单列响应式结构，也不处理技能说明正文的内容裁剪策略。

实现记录（2026-10-12）：Skill surface 已在首次渲染前读取 `appearance.tokens`，把同一份明暗与字号
同时落到文档根和 Ant Design `ConfigProvider`；页面根改为透明且所有响应式档位的页面级 padding 均为
零。包内回归用例分别钉住外观握手、失败时亮色降级、根节点写入、任意响应式档位无第二圈横向边距，
并禁止重新引入系统明暗媒体查询。S-SKILL-02 仍保持“待确认”，实现记录不冒充用户验收。

迁移约定：

- 入口仍是「插件 → 技能」与「管理技能」动作；App 只按 manifest 的 route surface 导航，不能保存
  Skill 插件 id、control 方法、列表 DTO 或页面 reducer；返回路径由 iframe 外的通用容器提供；
- 页面主流程仍是搜索、按来源筛选、打开详情、安装、删除与把技能加入新任务。详情、安装和删除确认
  仍使用原有交互顺序与企业级措辞；迁移不增加第二份同屏内容，也不改变破坏性操作确认范围；
- 初始加载使用结构化占位，刷新失败保留上一份列表并显示三段式错误；空态说明如何清除筛选；插件停用、
  surface 加载失败与断连由 S-APP-01/S-APP-02 的通用降级页承担，插件页面不复制平台状态页；
- 卡片加入任务后由 `composer` bridge 创建/选择会话并插入引用，不自动提交；过渡反馈留在卡片按钮上。
  普通模式沿用 160ms 状态过渡，surface 切换沿用 S-APP-02 三帧；减少动态效果时取消缩放和位移，
  以按钮文字/禁用态表达处理中；
- 亮/暗主题读取 surface bridge 令牌；宽屏保持四列密度，窄窗口依次降为两列和单列。长名称可换行，
  搜索、筛选、卡片、详情返回与确认操作均可键盘到达，焦点环不得被 iframe 容器裁切。

验收映射：

| 场景                            | 视觉基线              | 状态与行为证据                                                 |
| ------------------------------- | --------------------- | -------------------------------------------------------------- |
| 缺省目录、搜索与来源筛选        | S-SKILL-01 亮/暗      | 真实 catalog surface；筛选结果、空态与键盘顺序                 |
| 安装、删除与详情                | 复用既有详情/确认设计 | `plugin.call` 仅调用 manifest 声明 control；取消不修改目录     |
| 加入新任务                      | 复用既有卡片加号设计  | 新会话成功后才插入引用；失败不污染旧会话；不得自动提交         |
| 加载、断连、停用与 surface 崩溃 | S-APP-01 / S-APP-02   | 平台通用降级；旧列表不被空表覆盖；重连换新 session/MessagePort |
| 390px、长名称、键盘、减少动态   | 两套基线 + 通用容器   | 单列、可见焦点、静态处理中状态、亮暗主题令牌与无裁切焦点环     |
| 宿主与 surface 的背景、页边距   | S-SKILL-02 亮/暗      | 单一工作面；同一左边界；宿主令牌决定明暗；iframe 根透明        |

#### 12.5.2 消息通道 route 与会话观察面迁移基线

消息通道目录、连接设置与固定任务会话入口迁入隔离 surface 时**保持现有产品语义和操作顺序**，不借
架构迁移重做信息架构。以下两张图固定迁移对照：**S-CHANNEL-01，v1，2026-10-01，UX 初稿，
待实现对照**。可编辑源为 `assets/assistant-channel-surface-v1.html`，不包含真实账号、凭据、私人路径或
用户数据。

![S-CHANNEL-01 亮色：消息通道 route surface 目录](assets/ux-assistant-channel-surface-v1-light.png)

![S-CHANNEL-01 暗色：固定会话的 conversation-overlay 设置](assets/ux-assistant-channel-surface-v1-dark.png)

迁移约定：

- 消息通道插件声明一个目录 `route` surface 和一个固定会话 `conversation-overlay` surface；App 只从
  catalog 生成导航与工作栏入口，不保存插件 id、通道 DTO、control 方法、provider 名称、图标或文案；
- 目录仍按 provider 展示通道卡片。未连接时只有「连接」，已连接时展示名称、文字状态、「打开对话」
  与「设置」；缺少任务工作区时保留明确入口。连接认证、二维码、测试投递、重试与移除沿用现有流程；
- 「打开对话」调用通用 `conversation.open`，只提交工作区与会话标识。broker 必须核对目标工作区可见、
  会话属于该工作区且当前 surface 获得 conversation 能力；surface 不提交 app 路由、沙箱模式或 store action；
- 会话工作栏的插件入口只打开 `conversation-overlay`。surface 通过当前会话句柄判断是否存在自己的通道
  档案；无档案时不显示业务内容。关闭、会话消失、插件停用或重连会销毁实例并把焦点还给通用入口；
- 加载失败保留最后一份安全清单并显示问题、影响和恢复动作；连接断开、插件停用与 surface 崩溃由
  S-APP-01/S-APP-02 的通用降级承担，插件不得复制平台状态页；凭据仍只走 write-only configuration secret；
- 宽窗目录为两列，720px 以下单列；设置宽窗为主次两列，窄窗按通道设置、任务设置的顺序单列。状态同时
  使用文字和控件状态，不只靠颜色；长名称换行，所有操作均可键盘到达，焦点环不得被 iframe 裁切；
- 打开对话三帧为「静止 → 按钮内处理中且禁止重复操作 → 会话切换完成」。普通模式使用既有 160ms 状态
  过渡；`prefers-reduced-motion` 下取消位移、淡入与旋转，只保留相同文案、禁用态和最终状态。

验收映射：

| 场景                              | 视觉基线                     | 状态与行为证据                                                     |
| --------------------------------- | ---------------------------- | ------------------------------------------------------------------ |
| 未连接、已连接与打开固定会话      | S-CHANNEL-01 亮色            | catalog route；control 所有权；`conversation.open` 归属校验        |
| 通道设置与任务工作区/权限设置     | S-CHANNEL-01 暗色            | 当前会话句柄；关闭焦点归还；保存失败保留输入                       |
| 认证、测试投递、重试与移除        | 复用既有连接器交互           | 仅调用 manifest 声明 control/configuration；取消不改变连接         |
| 加载、断连、停用与 surface 崩溃   | S-APP-01 / S-APP-02          | 旧清单不被空表覆盖；重连换新 session/MessagePort；平台统一降级     |
| 390px、长名称、键盘与减少动态效果 | 两套基线 + 通用 surface 容器 | 单列、可见焦点、文字状态、静态处理中反馈、亮暗主题令牌与焦点无裁切 |

#### 12.5.3 Automation 诊断 settings surface 迁移基线

Automation 的主 route 已运行在隔离 surface；剩余的诊断导出仍由 App 直接 import 插件 React 组件。
本轮只切断执行域，不重做诊断页信息架构。以下图片固定迁移对照：**S-AUTOMATION-01，v1，
2026-10-01，UX 初稿，已完成首轮实现对照**。可编辑源为
`assets/automation-diagnostics-surface-v1.html`，图片不包含真实提示词、对话、工作区、路径或凭据。

![S-AUTOMATION-01：Automation 诊断导出 settings surface](assets/ux-automation-diagnostics-surface-v1.png)

迁移约定：

- Automation 新增一个 runtime `settings` surface；App 的诊断页只按 catalog 枚举此槽并渲染通用
  `PluginSurfaceHost`，不得 import Automation 组件、类型、文案或数据命令；平台运行环境检查、失败运行和
  对话回放继续由平台诊断页拥有，两者不互相复制；
- surface 保持“说明先于导出按钮 → 打开选择层 → 筛选并按定时任务/对话分组选择 → 确认导出 → 展示
  数量、体积与可复制路径 → 可选打开所在位置”的既有顺序；空选择禁用导出，取消不产生文件；
- 定时任务选择仍包含其运行记录；错误按“发生了什么、为什么、下一步”三段式呈现。一次新导出开始时
  立即撤下旧路径，失败不得继续显示上一次成功结果；没有 reveal 能力时不显示对应按钮；
- 亮/暗主题来自通用 appearance bridge；宽屏嵌入诊断设置正文，390px 下保持单列并让选择层占满可用宽度。
  长名称换行，路径可选择复制；焦点顺序为说明、导出、筛选、分组行、取消、确认，关闭后回到导出按钮；
- 选择层三帧为“点击前 → 读取与淡入 → 选择完成”。普通模式只做 180–240ms 淡入且不位移、不改变
  settings 容器尺寸；`prefers-reduced-motion` 下即时切换，以标题、边框、焦点与禁用态表达状态；
- surface 加载失败、停用、断连与重连由通用容器承担：失败只替换 Automation 区域，平台诊断仍可用；
  重连建立新 surface session 与 MessagePort，不复用旧句柄。

验收映射：

| 场景                        | 视觉基线                  | 状态与行为证据                                             |
| --------------------------- | ------------------------- | ---------------------------------------------------------- |
| 诊断页嵌入与导出入口        | S-AUTOMATION-01 亮色主屏  | catalog `settings` surface；App 无插件 import/DTO/文案     |
| 选择、筛选、分组与取消      | S-AUTOMATION-01 选择层    | 空选择禁用；取消零副作用；每次打开重读目标                 |
| 成功结果、失败与 reveal     | 既有组件行为 + 暗色失败态 | 旧路径先撤；数量/体积/路径可读；无能力不摆按钮             |
| 加载、断连、停用与崩溃      | S-APP-01 / S-APP-02       | 平台诊断不受影响；重连换新 session/MessagePort             |
| 390px、长文本、键盘与少动效 | 基线响应式与三帧说明      | 单列、可见焦点、可复制路径、即时状态切换且不依赖颜色或位移 |

首轮实现记录（2026-10-01）：manifest 以 `settingsPlacement: diagnostics` 声明放置位置，App
按 catalog 通用筛选并交给 `PluginSurfaceHost`，Automation 构建第二个隔离 HTML；清单、导出、揭示
全部改走带 surface session 的 `control.call`，不再调用 Host 专用诊断 RPC。App 源码中的 Automation
诊断组件、类型和动态 import 已清零。平台诊断与插件诊断仍位于同一滚动正文，但插件加载失败只占用
自己的通用容器，不影响平台自检、失败运行与对话回放。

#### 12.5.4 MCP 服务 route surface 迁移基线

MCP 服务目录、连接配置与测试操作迁入隔离 surface 时**保持现有能力和操作顺序**，但删除 App 对
MCP DTO、RPC、组件和状态机的所有权。以下三张图固定迁移对照：**S-MCP-01，v1，2026-10-02，
UX 初稿，待实现对照**。可编辑源为 `assets/mcp-surface-parity-v1.html`；图片只含示例回环地址与虚构
服务名称，不含真实服务、凭据、私人路径或用户数据。

![S-MCP-01 亮色：MCP 服务目录](assets/ux-mcp-surface-parity-v1-light.png)

![S-MCP-01 暗色：MCP 服务目录](assets/ux-mcp-surface-parity-v1-dark.png)

![S-MCP-01 窄屏：390px 单列目录](assets/ux-mcp-surface-parity-v1-narrow.png)

2026-10-12 的真实桌面截图暴露出迁移基线没有管住 iframe 与宿主的接缝：宿主处于亮色时，
surface 仍按系统媒体查询刷出暗色整面；宿主已经给 route 正文提供页边距，surface 又加一圈
`padding`，形成「白色页面里嵌一块缩进的黑页」。以下局部修订固定接缝，不改变连接器目录的
信息架构与行为：**S-MCP-02，v2，2026-10-12，UX 初稿，待确认**。可编辑源为
`assets/mcp-surface-alignment-v2.html`，亮暗两张图均直接引用产品 `tokens.css` 渲染。

![S-MCP-02 亮色：宿主与 MCP surface 共用工作面和左边界](assets/ux-mcp-surface-alignment-v2-light.png)

![S-MCP-02 暗色：由宿主外观令牌决定整页档位](assets/ux-mcp-surface-alignment-v2-dark.png)

S-MCP-02 约定：

- route 标题继续由宿主绘制；surface 根保持透明，不再重复绘制页面背景；
- 宿主与 surface 正文共用 `--space-page-inline` 形成的左边界，surface 不另加页面级横向
  `padding`；卡片内部仍用卡片自己的内边距；
- surface 首次渲染前读取 `appearance.tokens`，把 `scheme`、字号和字体平滑状态落到文档根，
  Ant Design `ConfigProvider` 同步使用相同明暗算法；读取失败降级为亮色，不猜系统设置；
- 连接器两列、管理入口、配置与重新连接操作保持现状；720px 以下仍切换为单列；
- 加载、空态、失败态与管理子页沿用同一透明根面和同一外观令牌，不得只修成功目录态。

实现记录（2026-10-12）：MCP route 与配置请求 surface 均在首次渲染前读取
`appearance.tokens`，把明暗、字号与字体平滑落到文档根，并通过 `@topos/ui` 的共享
`antdTheme` 驱动 Ant Design。独立 surface CSS 删除自有亮暗色板和系统主题媒体查询；route 根
删除第二圈页面级 padding，HTML、body 与根节点保持透明。新增包内外观接缝与页边距守卫；将
route padding 故意改回 `0 20px` 后精确红 1 条，逐字节还原后全包测试、类型、lint 与 surface
构建通过。初稿状态仍为待确认，不把实现记录冒充用户确认。

局部实现纠偏（2026-10-12）：连接器凭据弹窗沿用 S-MCP-02 的「同一工作面」判据，标题、
正文与操作条必须由同一个 Modal 容器表面绘制。嵌入式插件的 React 主题上下文与 portal
所在的宿主文档可以同时存在，因此宿主不得再用根级 `--card` 单独重画 `.ant-modal-body`；
正文保持透明并透出 Modal token 已确定的容器表面。该修订不改变连接器协议、表单结构或
插件所有权，仅修正共享浮层骨架的主题边界。

迁移约定：

- MCP 插件声明一个 `route` surface；App 只从 catalog 生成导航并托管通用 iframe，不保存插件 id、
  服务 DTO、传输类型、control 方法、工具清单、图标或业务文案；返回路径位于 iframe 外；
- 主流程保持「查看目录 → 搜索 → 添加或导入 → 编辑连接与凭据 → 测试 → 启用 → 查看工具」。新增或
  修改连接后必须先测试，测试成功不自动启用；取消编辑、导入或删除确认均不得改变原配置；
- 凭据只经 write-only configuration secret/handle 传输。页面可显示凭据来源和是否已配置，但不得回显
  原值；导入预览必须先列出将新增、更新、跳过的项目，确认前不写入；
- 初始加载使用结构化占位；空态提供「添加服务」和「导入配置」入口；刷新或测试失败保留上一份安全
  清单，并按「问题、影响、恢复动作」显示错误。插件停用、surface 崩溃与 host 断连由通用容器承担；
- 缺省已启用状态不额外堆叠徽章；未启用、连接失败和需要配置以文字、控件状态与形状共同表达，颜色
  只作辅助。工具清单按服务按需打开，同一份工具详情同一时刻只出现一次；
- 宽屏每行按身份、连接状态、操作三列排布，720px 以下改为单列；390px 下主操作保持两列，服务行按
  身份、状态、操作排序。长名称、命令和地址允许换行，所有按钮与输入均可键盘到达，焦点环不得裁切；
- 测试连接三帧为「原状态 → 行内测试中且禁止重复提交 → 成功或三段式失败」。普通模式只做
  160–200ms 的颜色/透明度过渡，不位移、不改变行高；`prefers-reduced-motion` 下即时切换，保留相同
  文案、禁用态与最终状态。

验收映射：

| 场景                              | 视觉基线                 | 状态与行为证据                                               |
| --------------------------------- | ------------------------ | ------------------------------------------------------------ |
| 目录、搜索、启用态与查看工具      | S-MCP-01 亮/暗           | catalog route；插件自有 control；App 无 MCP DTO/RPC/文案     |
| 添加、编辑、导入、删除与取消      | 复用既有表单/确认流程    | 测试先于启用；取消零副作用；导入预览先于写入                 |
| 凭据配置与来源显示                | 复用既有凭据输入流程     | write-only secret/handle；不回显原值；日志与错误不含密文     |
| 加载、空态、失败、停用与断连      | S-APP-01 / S-APP-02      | 保留安全清单；平台统一降级；重连换新 session/MessagePort     |
| 390px、长文本、键盘与减少动态效果 | S-MCP-01 窄屏 + 通用容器 | 单列、无横向裁切、可见焦点、静态处理中反馈、状态不只依赖颜色 |
| 宿主与 surface 的背景、页边距     | S-MCP-02 亮/暗           | 单一工作面；同一左边界；宿主令牌决定明暗；iframe 根透明      |

该基线不授权把 MCP 领域概念提升为平台能力。进程、网络、凭据、配置文档和工具注册只通过身份无关且
受策略约束的平台端口提供；服务生命周期、协议适配、配置 schema、测试语义与工具投影继续归 MCP 插件。

### 12.6 surface 资源交付

> **注记（2026-10-29）**：本节 session URL「短期」的字面含义已被 [`topos-plugin-surface-retention`](../topos-plugin-surface-retention/design.md) 改写为「不可猜；挂载期间经 control 通道滑动续期，卸载或失效即吊销」（用户裁决 2026-10-29，宿主改为同一会话滑动续期、卸载即吊销）。下文原论证保留不改。

host 依据目录与 surface lifecycle 提供不可被目录遍历的资源端点：runtime surface 要求 active，management
surface 要求 trusted + compatible 且资源摘要有效。每个 surface 文档获得独立、不可猜的
session URL，响应附带严格 CSP，入口及子资源必须匹配 catalog 摘要：

- remote-host 通过 HTTPS 的隔离 origin 提供；不得与 app、控制 API 或用户内容共用 origin；
- local-host 通过 loopback 随机端口或 Tauri 已审计的只读自定义协议提供，语义与远程端一致；
- app 只把 session URL 放入 sandboxed iframe，不读取或改写插件 HTML；
- 禁止 surface 直接携带长期 bearer token；首帧握手后取得绑定当前窗口与 surface 的短期端口；
- 缓存键包含插件摘要，升级后旧资源与旧消息端口全部失效。

HTML 响应至少设置 `default-src 'none'`、摘要绑定的 `script-src`/`style-src`、受控 `img-src` 与
`font-src`、`connect-src 'none'`、`form-action 'none'`、`frame-src 'none'`、
`base-uri 'none'`、`object-src 'none'`、`Referrer-Policy: no-referrer` 和 `nosniff`。网络访问一律经
broker，不由 iframe 直连。父 app CSP 只放行当前 host 协商得到的 surface 文档 origin。资源端点
必须支持 `text/html` 入口及 catalog 允许的精确 MIME；URL fragment 承载 nonce，查询串与路径不得
携带长期票据，避免日志与 referrer 泄漏。

**裁定（2026-10-09，`fix/plugin-surface-csp`）：运行时注入样式走一次性 nonce，CORS 只对沙箱
`null` 源的子资源。** 真实 Host 进程下复现：`sandbox="allow-scripts"` 的文档源是 `null`，Vite
产物的 `<script type="module" crossorigin>` / `<link crossorigin>` 按 CORS 取而响应不带
`Access-Control-Allow-Origin`，整页不执行；补上许可后，antd 的 CSS-in-JS 写进脚本创建的
`<style>` 又被 `style-src 'self'` 全部拦下（`style.sheet === null`）。此前的用例与截图都没走真实
响应头，因此没暴露。修法与约束：

- **不放开 `'unsafe-inline'`**：混入文档的标记可借内联样式按选择器逐字外传页面内容。
- Host 对**每一次**文档响应签发一枚新 nonce，写进该响应的 `style-src 'self' 'nonce-…'`，并在
  `<head>` 起始处插入一行 `<meta property="csp-nonce" nonce="…">`（与 Vite 约定同名）交给文档；
  同一会话地址重新载入也不复用。这是 Host 对插件 HTML 的唯一改动，插件包字节与摘要校验不变；
  上文「app 不读取或改写插件 HTML」仍然成立。子资源的 CSP 不生效，不带 nonce。
- `@topos/plugin-ui-api` 在 `connectPluginSurface` 最先一步接手这枚 nonce：此后**脚本创建**的每个
  `<style>` 都盖上它（组件库、弹层滚动锁等一并覆盖），插件不在各自的 `ConfigProvider` 里传它。
  解析器从标记造出的 `<style>` 不经这里，照旧被拦。能调 `createElement` 的只有 `script-src 'self'`
  放行的插件自身脚本，它本就读得到 nonce，因此不扩大权限。未选 `ConfigProvider csp` 是因为它
  够不着组件库之外的注入点，且要求十余个插件各改一处。
- CORS：只对 `/plugin-surface/` 下、会话有效且摘要匹配的**子资源**响应，且请求 `Origin` 恰为
  `null` 时给 `Access-Control-Allow-Origin: null`（附 `Vary: Origin`）；文档本身（经导航载入，
  不需要）、拒绝响应、其它源与其它路径一律不给。地址本身是短期不可猜的会话能力，这句许可不扩大
  谁能拿到地址。
- Wire：`plugin-acceptance/test/host/surface-browser-isolation-wire.test.ts` 起真 Host、在真浏览器的
  沙箱 iframe 里载入官方界面，断言无 CSP / CORS 拦截、注入样式全部生效且带 nonce。

### 12.7 首版 app bridge 能力

首版能力名与参数 schema 固定在 `@topos/plugin-contract`，不允许迁移页面时临时加私有消息：

| 能力族        | 首版操作                                                                                                                            | 约束                                                                 |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| navigation    | `targets`、`open`；后续可扩 `openConversation`、`openResource`                                                                      | 先发现平台签发的不透明目标句柄，再以句柄打开；surface 不提交路由名   |
| workspace     | `current`、`list`、`select`、`pickFile`、`pickDirectory`                                                                            | 列举与切换只使用工作区标识和名称；不把真实路径泄给 surface           |
| conversation  | `create`、`select`、`open`、`subscribeSummary`                                                                                      | 不暴露 app store；打开既有会话前核对工作区可见性与归属               |
| composer      | `insertText`、`attachHandle`、`requestSubmit`                                                                                       | submit 必须有用户手势或既有审批                                      |
| catalog       | `read`                                                                                                                              | 只读平台目录 DTO；平台目录用闭合 kind，插件目录用 manifest 声明的 id |
| preference    | `read`、`write`                                                                                                                     | 闭合键空间与逐键 schema；首版只含 `keepAwake`                        |
| appearance    | `tokens`、`installThemePack`、`applyTheme`、`previewThemePack`、`clearPreview`                                                      | 主题包只含验证后的令牌/资产；临时预览可恢复，不执行 CSS/JS           |
| assets        | `resolveBlob`、`resolvePluginAsset`                                                                                                 | 返回短期只读 URL，不返回宿主路径                                     |
| control       | `call`、`subscribe`                                                                                                                 | 只能访问当前插件声明的方法与 topic                                   |
| configuration | `read`、`validate`、`patch`、`secretSet`、`secretClear`、`secretStatus`、`readModelBinding`、`writeModelBinding`、`migrationStatus` | management surface 专用；secret 永不 read，不能激活 runtime          |
| presentation  | `read`、`resolveResource`                                                                                                           | 只接受绑定当前 plugin/surface/event/generation 的 instance handle    |
| diagnostics   | `reportSurfaceError`                                                                                                                | 限流、去敏，不接受任意日志文件上传                                   |

`catalog.read` 区分两种请求：模型、资产与召唤项使用平台闭合 `kind`；插件目录使用
`{ kind: 'plugin', id }`，其中 `id` 必须来自提供方 manifest 的 `declares.catalogs`。App 只把任意
插件目录 id 转交 `plugin.catalog.read`，不得按官方插件或目录名分支。提供方在 Node 入口注册同名
`catalog` 贡献；Host 只允许唯一一个处于 `active` / `degraded` 状态且声明与注册一致的所有者，再把
只读结果经 broker 返回。零提供方、重复所有者、未声明或未注册都 fail-closed。这样任意 surface
都能消费另一插件公开的目录，而 App、Host 与消费者都不需要导入提供方 DTO。

迁移台账必须证明 team/wiki/automation/MCP/external-agent/desktop-pet/app-theme 的每个现有 app 依赖
落入上述能力或一个经单独平台评审的新通用能力。external-agent 使用
conversation/composer/navigation/resource 句柄；设置页凭据只能经 configuration 的 write-only secret
操作发往 host，不能复用要求 runtime active 的 `control.call`，app 与后续 iframe 均不回读明文。
desktop-pet 的独立窗口不经过 app bridge，见 §13。

### 12.8 host 插件到 app 的 AppEffectPort

后台插件不能依赖某个 surface 恰好打开。`@topos/plugin-node-api` 因此提供通用、连接作用域的
`AppEffectPort`，其信封与 effect schema 位于 `@topos/plugin-contract`。host 插件只能发布 manifest
声明且已授权的 effect，不能取得 app store、窗口对象或裸 transport。

effect 分两类：

- **desired state**：如 `appearance.apply-theme`。host 保存每个
  `{pluginId, effectKind, target}` 的最新值；客户端连接或重连后重放，后值覆盖前值；
- **command**：如 `notification.show`、`navigation.request`。信封带 effect id、幂等键、TTL 与明确
  target policy；只有收到 app ack 才算已执行，断线可在 TTL 内按幂等键重投。

通用规则：

- app 握手声明它支持的 effect kinds 与版本；不支持的 optional effect 令相关 contribution degraded，
  required effect 令其 unavailable，不执行插件专用回退；
- target policy 只能是 `all-windows`、`active-window` 或宿主已持有的 opaque window handle；多窗口时
  不允许按连接顺序猜目标；
- 没有合格客户端时，desired state 留待重放；command 返回 `no-client`，除非清单声明可在 TTL 内排队；
- 每个 effect 绑定 plugin generation 与 host connection epoch；插件停用、撤权或连接重建后旧 effect
  与 ack 全部失效；
- 每种 desired-state effect 在 contract 中必须定义 `reset` 语义与清理 deadline，缺省
  `revert-on-generation-end`。generation 失效时 host 发布带新权威 epoch 的 tombstone；app 即使漏收
  tombstone，也必须在 catalog generation 变化时按本地已应用所有权表主动 reset，并回 ack；
- tombstone deadline 到期未 ack 时，host 标记 `cleanup-pending`；本地 native 资源由 desktop 通用代理
  强制回收，远程 app 在下次握手前先执行 reset。不得仅靠拒绝旧消息来冒充已撤销；
- effect 只有经用户明确操作转存为 `user-owned` 状态才可脱离插件 generation。所有权转移必须产生
  独立用户偏好记录与 ack；插件不得自行声明保留。比如模型调用主题插件只产生 plugin-owned 状态，
  停用后恢复此前 user-owned 主题；用户明确“保存为我的主题”后才可保留已验证的主题包；
- 需要用户手势或确认的 navigation/composer/native effect 只能由 app 在满足条件后 ack，host 不得把
  “已发送”记成“已执行”；
- app 处理器只按 effect kind 分派通用平台动作，不按 plugin id 分支；local-host 与 remote-host 使用
  同一信封。

app-theme 的工具调用发布 `appearance.apply-theme` desired state；automation 发布 notification
command。停用 app-theme 会恢复此前用户主题。AppEffect 不承载 desktop-pet 或其他单插件状态。

这样网页 app 不需要安装插件 JS，也不需要知道插件位于本机还是远程主机。

## 13. app 与原生壳能力

插件不得让 app 新增具名 Tauri invoke。desktop 壳只保留零插件本身也成立、或已有两个独立生产
消费者的原生能力代理，例如：

- 文件/目录选择；
- 系统通知；
- 外部链接打开；
- 唤醒锁与自动启动；
- 主题与系统外观读取。

插件清单声明所需能力，bundled 目录决定是否允许，surface/native session 再裁成最小集合。路径、
文件句柄和外链协议都在壳侧校验。当前仓库的 `ProcessSupervisor` 类型/实现属于 external-agent，**不是**
可直接复用的平台原语。本 change 把身份无关的长进程/双向 stdio supervisor 类型迁入
`@topos/plugin-node-api`，由 host 组合根用 identity-neutral Node process backend 具体化，只暴露按
scope 归属的 spawn/stdin/stdout/stderr/signal/health/cancel handle；host 不 import 任一消费插件类型。
它**不复用也不修改** core 的 `exec.runner`：后者是一次性 `run(): ProcessRunResult` 且穿 agent sandbox，
没有可持有 child/stdin/signal 语义。process capability 按 manifest 原生能力声明、bundled/installed
授信与 deployment policy 单独裁决 executable digest、参数、环境、cwd、网络/GUI 与终止权限；这不是
新增第十一个 core seam，而是 host 组合根提供的 Node 平台能力。MCP、
external-agent 与 pet companion 分别通过同一 capability handle 接入，三条 wiring 用例是它成为平台
原语的证据。

### 13.1 process capability 的显式 deployment policy

process capability 使用三份彼此独立、只可收窄的事实，不能把其中任一份冒充另一份：

1. manifest 的 `runtime.nativeCapabilities` 是插件请求的能力上限；
2. distribution profile 的 `nativeCapabilities` 只表示该部署允许候选继续请求这个能力，**不是执行授权**；
3. Host/CLI deployment policy 决定本次部署是否提供能力，并把 executable 与逐项权限裁成可执行 grant。

有效权限是下面交集；任一项缺席或拒绝都 fail-closed，不按来源优先级回退，也不允许用户授权扩张前面
任一层的上限：

```text
manifest request
∩ trusted candidate source/package digest
∩ distribution nativeCapabilities eligibility
∩ deployment profile availability and ceilings
∩ executable grant
∩ live plugin identity/generation/data-scope epoch
```

manifest 请求采用版本化、身份无关的声明。下面是 v1 的规范形状；`requestId` 与 `executable.id` 只在
owner 内稳定，不是平台已知插件或程序名：

```ts
interface ProcessPermissionsV1 {
  readonly args: {
    readonly fixedPrefixes: readonly (readonly string[])[];
    readonly allowTrailing: boolean;
    readonly maxCount: number;
    readonly maxBytes: number;
  };
  readonly env: {
    readonly inheritKeys: readonly string[];
    readonly literalKeys: readonly string[];
    readonly secretSlots: readonly string[];
  };
  readonly cwd: {
    readonly kinds: readonly ('user-home' | 'workspace' | 'plugin-data' | 'user-selected')[];
  };
  readonly network: boolean;
  readonly gui: boolean;
  readonly signals: readonly ('terminate' | 'interrupt' | 'kill')[];
  readonly readyDeadlineMs: number;
  readonly health: 'none' | 'process' | 'owner-probe';
  readonly restart: { readonly maxAttempts: number; readonly windowMs: number };
}

interface ProcessCapabilityRequestV1 {
  readonly id: 'process';
  readonly version: 1;
  readonly requestId: string;
  readonly executables: readonly (
    | {
        readonly id: string;
        readonly source: 'packaged';
        readonly path: string; // package-root-relative，禁止绝对路径、.. 与符号链接逃逸
        readonly sha256: `sha256:${string}`;
        readonly permissions: ProcessPermissionsV1;
      }
    | {
        readonly id: string;
        readonly source: 'system';
        readonly commandNames: readonly string[]; // 裸名称；空数组只允许 userSelected=true
        readonly userSelected?: true;
        readonly permissions: ProcessPermissionsV1;
      }
  )[];
}
```

`args` 的 fixed prefix、尾参许可与尺寸上限同时成立；没有 `allowTrailing` 就只能执行完整匹配的 argv。
`cwd` 传递的是 Host 签发的 scope/root reference，不是插件自报任意绝对路径。`env.inheritKeys` 由 broker
从 Host 环境取值，`literalKeys` 只允许本次调用携带的非 secret 值，`secretSlots` 只允许 opaque slot；
插件不能取得完整 `process.env`。`network/gui/signals/ready/health/restart` 都必须显式声明，缺省值分别是
false、false、空、拒绝启动、`none` 与零次重启，不以“字段没写”表示全开。

deployment policy 使用同一组 permissions 字段表达 ceiling，并按 executable 形成 grant。持久 grant
至少绑定：

```ts
interface ProcessExecutableGrantV1 {
  readonly version: 1;
  readonly plugin: { readonly id: string; readonly packageDigest: `sha256:${string}` };
  readonly capability: 'process';
  readonly requestId: string;
  readonly executableId: string;
  readonly executable:
    | {
        readonly source: 'packaged';
        readonly path: string;
        readonly sha256: `sha256:${string}`;
      }
    | {
        readonly source: 'system';
        readonly path: string; // Host 解析并 canonicalize 后的绝对路径
        readonly sha256: `sha256:${string}`;
      };
  readonly permissions: ProcessPermissionsV1;
  readonly revision: number;
}
```

packaged executable 必须同时满足 manifest 的 catalog-relative path/sha256、已验证的插件包摘要与当前部署
profile 的 packaged-process grant；distribution 的字符串许可不能替代这条 grant。Host 每次启动前重新
检查路径仍在 catalog package root 内、没有符号链接逃逸、文件摘要仍匹配，然后只把该 canonical path
交给 backend。

system executable 只能由 Host 使用部署方 PATH/显式用户选择解析；插件提供的裸名称或路径不是授权事实。
首次授权时 Host 展示 canonical absolute path 与 sha256，用户确认后把 grant 绑定到
`{plugin id, package digest, capability, requestId, executableId, absolute path, sha256}`。每次启动前必须按
同一规则重新解析并计算摘要；PATH 解析到另一文件、文件内容变化、插件包摘要变化或 grant 字段不再落在
manifest/deployment ceiling 内，均立即失效并要求重新授权。旧 grant 不按文件名、插件版本范围或“同一
供应商”自动迁移。

deployment profile 是组合根只读配置：desktop local-host 随发行物提供本机 ceiling，remote-host 由服务
部署方提供，CLI 由本次 invocation profile 提供。system grant 是用户级可变文档，以 DocStore 原子写入
`<home>/users/plugin-native-grants.json`；它与插件代码授信账本分离，按 plugin package digest 精确绑定，
不得因代码已 trusted 自动生成。installed 插件没有这份显式 grant 时一律拿不到 system executable；
bundled 身份也不豁免。

grant 文档只持久化 identity、path、digest、permission ceiling、revision 与审计时间，不保存 argv、cwd
实值、stdin/stdout/stderr、环境变量值或 secret 明文。环境 secret 继续存于平台 secret store；grant
只保存允许引用的 slot 名，broker 在 launch 时解析并直接注入 backend，值不返回插件、不写诊断。
system absolute path 属于敏感本机元数据，文档继承用户配置目录的最小文件权限，跨用户、跨数据根或
remote deployment 不复制。

用户撤销、distribution/deployment policy 收窄、插件 disable/revoke/drain、package digest 变化、system
binary digest 变化或 data-scope epoch 结束时，broker 先递增 grant/scope revision，使旧 handle 的
launch/write/end/signal/health 同步 fail-closed，再只终止该 exact identity/scope 拥有的进程树。撤销和
摘要失效不得只阻止下一次 launch；已经运行的 child 也必须进入受限 stop 流程。后台回收完成后才可为
同一插件新 generation 签发新 handle。

桌宠的 composer UI 位于插件 surface；现有独立透明窗口、命中区、
cursor channel 与 input-busy 原生实现整体迁入 desktop-pet 包自带的按平台签名 companion executable，
由上述通用进程监督能力按 manifest 资产摘要启动和回收。desktop/app 不提供 window/pet API，
不加载 companion 代码；网页/remote-host profile 缺少桌面 companion 能力时，该独立窗口 contribution
明确 unavailable，不能回退到 app 专用实现。迁移完成后的 MCP、external-agent 与 companion 是三类
真实生产消费者，不是为桌宠新造的单消费者接缝。

主题插件需要改变主应用外观，走 app 提供的通用 `appearance.installThemePack/applyTheme` 能力；
主题包只含经 schema 与资源摘要验证的数据，不能带 CSS/JS。插件不能直接操作主页面 DOM 或导入
app store。

外观 surface 的事前 UX 基线沿用已裁决的两张初稿：
[`ux-v1-light.png`](../topos-theme-settings-preview-safety/assets/ux-v1-light.png) 与
[`ux-v1-dark.png`](../topos-theme-settings-preview-safety/assets/ux-v1-dark.png)。迁移只改变所有权与隔离边界，不删减亮/暗模式、
主题卡、图片创建、壁纸叠加、字体和动效。拖动壁纸叠加参数时，插件通过通用外观预览请求临时绘制，
松手才安装更新后的主题包；关闭或崩溃时 app 恢复已提交外观。这个预览通道不是主题私有 API：它只接受
与 `installThemePack` 相同的结构化主题包，不暴露 DOM、CSS 变量或 app action。

主题包的冷启动灌回同样不能让 app 调用某个插件的私有 control。平台提供只读
`appearance.theme-packs` RPC，host 仅聚合当前 active/degraded、在 manifest catalog descriptor 中把
`projectionTarget` 声明为该平台目标且注册同名 catalog 的提供方；owner-owned catalog id 留在插件，
平台只解释投影目标，不含官方插件 id，也不选择具体实现。同一目标允许多个提供方，结果按插件 id 与
catalog id 确定性聚合；只有运行贡献与静态声明一致才可调用。
零提供方时返回空清单。主题包的保存与删除仍由 owning surface 调用自身声明过的私有 control，
app 只持久化所选主题的稳定 id，因而替换或移除 app-theme 插件不需要修改 app/host。

### 13.2 两种完整部署 profile

| profile            | app 所在位置  | agent runtime  | 完整能力                         |
| ------------------ | ------------- | -------------- | -------------------------------- |
| desktop local-host | Tauri webview | 本机 sidecar   | 是，受本机接缝与权限限制         |
| web remote-host    | 普通浏览器    | 远程 host 服务 | 是，受远程工作区与服务器策略限制 |

两者都是 `@topos/host` 的部署方式，不新增组合根。至少下列能力必须由 local-host 或 remote-host
提供：任意工作区文件访问、子进程、`exec.runner`、`exec.searchRunner`、双向 stdio、长驻进程监督、
持久后台调度、服务端模型凭据和可信内容摘要校验。平台能力不得命名为 MCP 或 external-agent。

浏览器可提供的 IndexedDB、File System Access API、Web Worker 或用户粘贴的 API key 都不得冒充
上述接缝的等价实现。browser-only agent runtime 明确不在本 change 的实现、任务和验收范围；未来若
需要，必须另立 change，并承认它是第三个组合根，而不是把它伪装成部署 profile。

### 13.3 host 连接与鉴权

- app 启动时先进行 host protocol 版本协商，再取得 plugin catalog 与用户授权状态；
- local-host 只监听 loopback 随机端口，票据单次使用、短期有效并绑定桌面实例；
- remote-host 必须使用 TLS、正常用户身份与 origin 校验，不接受 URL 中的长期凭据；
- 重连后所有 control/surface/native 句柄重新签发，旧连接句柄不可复用；
- 插件不知道 app 连接的是 local-host 还是 remote-host，也不能自行打开旁路连接；
- host 能力协商结果进入依赖解析，缺失能力表现为 unavailable/degraded，不表现为空列表。

## 14. 配置与模型绑定

### 14.0 运行期模型绑定资源

模型槽是插件声明，绑定文档仍是平台统一保管的用户配置；两者之间不得再由组合根逐插件造
`ImageGenerationPort` 一类专用端口。组合根每轮只读取一次模型文档，按 owner-bound 认领把绑定
分发出去；新增模型型插件不修改 core、host 或 CLI 的运行装配。分发只有两条路，且**都只交给在
自己 manifest 里声明了该槽的那一个 owner**：

- 工具：`ownerBoundModelToolExtensionContribution(slot, (bound) => ToolExtension)`，物化器经
  `assertOwnerBoundModelSlot` 校验归属后把 `ResolvedModelProfile + apiKey` 交给 factory；
- 运行贡献：`auxiliaryModelSlots` 声明的槽经 owner-scoped auxiliary access 调用。文本/向量端口继续
  封装 transport；后续裁决 [记忆重排模型](../topos-memory-rerank-model/design.md) 增加通用 `bind`
  回调，专用协议所有者在调用时接收自己声明槽的档案与凭据，平台仍不解释其协议。调用器在调用
  前后检查插件代有效性；共享配置口袋仍不保存凭据。

所有插件共享的 `AgentConfig.extensions` **不是**权限边界，因此里面不放任何凭据：唯一与模型绑定
有关的键是 `topos.platform.model-binding-status`，值只有 `isBound(key): boolean`，供知识库这类
「另一个插件有没有可用」的可用性事实使用。旧键 `topos.platform.model-bindings` 及其
`resolve(key) → { profile, apiKey }` 已删除；换键而不是原键换形状，残留的旧读者拿到 `undefined`
即 fail-closed。

三份访问面（明文解析面、auxiliary access、状态面）的 allowlist 都**只**是 owner-bound 槽集合。
不存在「全部已启用槽减去 owner-bound 槽」的兼容集合：manifest 声明了却没有贡献认领的槽（加载失败、
贡献改名、某个产品形态没装该贡献）不进入任何可解析面，状态面也答「未绑定」——缺省拒绝，而不是
静默落进共享口袋。

这不是第十一个 core seam。它不替换 `model.transport`，也不由 core 解释某个插件要调用的协议：

- `model.transport` 继续只负责主模型以及它已经声明的通用文本/向量能力；
- 图像生成的 `/images/generations` / chat-image 请求体、回包与格式判断归
  `@topos/plugin-image-generation`；
- 图像理解、重排序等插件同样各自拥有协议适配器，不把领域端点重新塞回 core；
- 没有绑定时插件贡献返回空表，不能装一件调用必败的工具；
- `AbortSignal` 从通用 `ToolExtensionContext.run` 取得，不为每个插件另加组合根参数。

当前 Node 内核插件与 host 同进程、同信任级；按 owner 分发撤掉的是平台**主动递给**每个插件的那条
密钥通道，不冒充进程内安全边界（同进程代码仍可绕开平台去读盘）。未来若
安装插件降到低信任级，必须用进程隔离、manifest 槽授权和受限 broker 另行实现，不能靠 JavaScript
对象包装宣称密钥隔离。

截至本 change 的迁移实现，图像生成与图像理解的协议适配器均已回到各自插件，core 对应具名
端口以及 host/CLI 的专用端口注入已经删除。知识库消费的一格“识图槽是否已绑定”兼容事实也只
通过服务槽物化：图像理解从 `registrar.manifest.declares.consumedSlots` 严格解析自己唯一声明的
slot id，知识库作为 owner 在消费边界结构校验贡献值。两包只在 manifest 中保留
`required:false` 的可选关系；provider 不静态 import owner，也不形成 npm 依赖。owner 缺席或停用
时图像理解仍可激活，不能把这条可降级关系写回 `requires`，更不能把识图协议接线放回组合根。

### 14.1 插件配置

每个插件获得自己的配置命名空间：

```text
plugins/<pluginKey>/config.json
```

`pluginKey` 是 package name 的可逆 base64url 编码，不使用可能碰撞的字符替换。配置 schema 是
manifest 指向的静态 JSON Schema 资产；host 在执行插件代码前校验其摘要。纯版本迁移函数必须位于
独立 `migration.entry`，不能由 runtime `activate()` 注册，也不能要求插件 enabled。
host 负责版本、备份、逐数据源原子写入与恢复编排，不解释字段；失败时保留旧数据并把插件置为
`migration-pending` 或 degraded。

JSON Schema 可用受控注解声明 `x-topos-secretSlot`，slot id 在 manifest 静态对账。secret 明文不进入
配置文档、app store、surface 回读结果、日志或 migration receipt，而进入 host 的通用凭据 vault，键为
`{pluginId,slotId}`。这个 vault/handle 同时服务 MCP、connector、assistant-channel 与模型凭据，是多
消费者平台设施，不含具体插件字段。

management bridge 对普通配置只提供带文档版本的 path patch；secret path 在普通 patch 中一律拒绝，
因此 redacted config 更新不会把既有密钥抹掉。secret 只有 `set`、`clear`、`status(has/invalid/lastChanged)`，
永远没有 read；轮换是新的 set，clear 明确删除。插件 runtime active 后只按声明 slot 获得受限 credential
handle，不从 host 取得任意 vault。首次录入、轮换和清除都可在 trusted-but-disabled/unavailable 状态
完成，不依赖 plugin control。

### 14.2 旧数据迁移

每个插件 manifest 可声明 `legacyIds`、`legacySources` 与独立 `migration.entry`。授信允许迁移代码被
加载，enabled 只控制行为贡献：bundled 插件随发行物受信；installed 插件在摘要被批准前不得运行
迁移入口。迁移入口取得的 `MigrationContext` 只能读取 manifest 声明的旧数据源、返回确定性的目标
文档、`secretWrites[{declaredSlotId,value}]` 与清理计划，不提供工具、模型、网络、后台任务、AppEffect
或任意 DocStore/vault 访问。secretWrites 只能命中 manifest/schema 已声明 slot；host 不解释旧字段，
只把插件转换结果写入通用 vault。

`legacySources` 必须把共享文档声明到稳定 locator + 精确 selector（JSON Pointer 或规范化数组成员键），
不能只说“整个 config.json”。发行 legacy catalog 汇总所有产品 profile 的 selector claims；installed
插件只能使用其可验证 ownership proof 中的 claims。迁移 entry 只能读自己 selectors，cleanup plan 也
只能删/改这些 selectors，不能返回整文档替换。

跨 `DocStore`、用户 `config.json`、模型绑定与浏览器 localStorage 不存在真实的全局原子事务，因此
不得伪称“一次原子迁移”。通用迁移器实现**可恢复、幂等的 saga**：

1. 枚举并读取声明过的旧数据源，记录摘要与恢复备份；
2. 必需 source（含 app-local）未齐全时不提交任何目标写；齐全后调用插件 migration entry 计算完整
   migration plan，先做 schema、所有权与全局目标冲突校验。普通文档按 `{targetDoc,path}`、secret 按
   `{pluginId,slotId}` 归并；同一 target 的多源写只允许 canonical bytes/keyed fingerprint 相同并合成
   一次，不同则 `MIGRATION_TARGET_CONFLICT`、保持 pending 且所有旧源原样保留；
3. 每个 host 数据源各自执行“临时文档 → 原子替换 → source receipt”，已经提交的 source 不回滚成
   未知状态；崩溃后按 receipt 和输入摘要续跑；
   归并后的 secretWrites 用 `{migrationId,pluginId,slotId,planDigest}` 作为 vault 幂等键逐 slot 原子 set，
   receipt 只记录 slot、vault version 与 host 内部 keyed fingerprint，不含明文；若在 set 后、receipt 前
   崩溃，重跑命中同一幂等键，不产生第二份 secret 或要求 host 识别插件字段；
4. app localStorage 通过通用 app→host legacy-import 协议上送 `{sourceId, digest, value}`，host 返回
   receipt；app 只在 receipt 持久化后标记已导入，不让 host 假装能直接事务化浏览器存储；
5. 所有必需 source receipt 齐全后写总 receipt，再按保留策略清理旧数据。任一步失败都保留原数据、
   已提交 source 的 receipt 与可重跑诊断，不覆盖成半份目标。

共享旧源的清理另有全局 barrier，不能由单插件总 receipt 触发：coordinator 在任何目标/清理写之前归并
发行 ownership catalog、portable proof 与当前 catalog 的全部 source selector claims，拒绝重叠但非字节
等价的 claim。每个插件只对自己的 selector 做带 source digest/version CAS 的 field-level patch；CAS
失败必须重读、重算、重验冲突，禁止用旧 snapshot last-write-wins。CLI/desktop/多 host 并发通过
DocStore cross-process exclusive lock 或等价部署级 migration coordinator 串行化；后端不能提供安全
互斥/CAS 时迁移保持 pending，不能冒险写。

未迁移、未安装、属于另一 product profile 或无法证明 owner 的 selector 永不清除。只有该 source 的
全部已证明 consumer selectors 都有总 receipt，且保留期与目标可读性条件都满足，才允许删整个旧源；
否则最多删除当前插件已完成且互不重叠的 selector，并保留其他字段/数组成员。`disabled.json`、
`ModelProfileDoc.bindings` 与用户 `config.json` 必须用这条规则，保证 CLI 先迁 A 不会清掉桌面稍后才迁的 B。

若 app 未连接而插件存在必需的 app-local source，迁移保持 pending，插件行为 activation 被阻断；不能
用缺省值跳过。disabled 但已授信的插件仍可完成迁移；撤权、卸载或删除 migration entry 前必须先完成
或显式导出恢复包。

迁移基线至少覆盖：

- `capabilities/disabled.json` 的短 id → npm package id；曾停用的插件升级后仍停用；
- `config.json` 的 `topos.*` 配置口袋 → 对应 `plugins/<pluginKey>/config.json`；
- `ModelProfileDoc.bindings` 的旧槽 key → manifest 声明的新槽，绑定不丢失；
- host/CLI 的环境变量锁定与 bundled pinned 策略 → deployment policy，优先级保持不变；
- assistant channel、MCP、automation、desktop-pet、theme 等专用 DocStore/localStorage 文档；
- 最近路由与 surface 偏好中的旧 capability/surface id。

降级时旧版本只读旧文档；新版本 migration receipt 不删除旧文档，至少保留一个发行周期。若双写会
破坏单一事实来源，则明确不支持降级，并在升级前展示不可逆提示；不得悄悄猜测。清理旧数据前必须
同时满足总 receipt、保留期与目标版本可读性检查。

含旧明文凭据的数据源在总 receipt 前保持原样以便失败恢复；总 receipt 后按保留策略转入受限加密备份
或清理。不得为了“安全迁移”在 vault receipt 尚未持久化时先删旧 secret。降级若需要还原旧明文，必须
从该受限备份显式恢复并审计，不能把 secret 写进普通 migration receipt。

### 14.3 模型槽

模型槽是静态描述符的一部分。通用能力页按槽定义展示绑定，不维护图像、记忆等具名分支。运行时
通过作用域 context 取得已绑定端口：

- 必需槽未绑定：对应贡献不装，插件状态说明原因；
- 可选槽未绑定：插件自己声明的降级路径生效；
- 插件不能读取其他插件的绑定或主模型密钥；
- transport 仍由组合根具体化，凭证不交给插件。

## 15. 事件、协议与历史兼容

- 新插件事件统一使用 `plugin.<pluginKey>.<local-event>` 命名空间，通过协议未知事件逃生舱传输；
  `pluginKey` 可逆且无碰撞，不为单个插件抬协议次版本。
- **每一个新命名空间的 extension 事件**在写入时必须携带闭合、版本化的 `modelProjection` 判定：要么
  `{ kind: 'operation', operation: ProjectionOperationV1 }`，要么 `{ kind: 'none' }`。
  `ProjectionOperationV1` 完整覆盖 `system | message | replace | slot`，以及 role、content、
  `replacesThroughSeq`、slot 与 audience；它不是只装文字 frame 的缩水结构。插件 SDK 在事件进入
  EventStore 前生成完整 operation 或明确声明不进入模型；core 只校验通用 schema、盖来源印章并运行
  fabricated string 守卫。通用 apply 必须继续保持 replace/maskBoundary、slot 替换/清空、audience 与
  tool_use/tool_result 延迟释放语义。回放只读事件中已封存判定，不调用插件 projector，不因插件停用
  而变化。
- 冻结 v1 插件事件继续写出**完全相同的 event value bytes**，不得内联新字段。写入管线先追加原事件并
  取得 store seq，再追加指向 `{targetSeq,targetEventDigest}` 的通用 materialization receipt；receipt
  持久成功前该事件不得进入模型请求。第二次追加失败时，原事实保留、会话进入
  `projection-pending`，禁止继续 run；受限 compat/materializer 幂等补写 receipt 后恢复。这里明确不是
  跨两次 append 的原子事务，但不会出现“模型已经看见、投影尚未记录”。插件拿不到裸 EventStore，
  只能经这条受控写入管线产生冻结事件。
- “已持久化”与“可向外发布”分开：当前 `SessionLog.append()` 首次 store append 后立即发
  `SESSION_EVENT_APPENDED` 的行为必须改造。冻结事件的原 value 与 model/UI receipts 都成功持久化后，
  publication gate 才把它们作为一个连续 batch 发布给 app/live subscribers，并把订阅 cursor 推进到
  receipt 末尾；app 不会先看到一条无法区分 none/pending 的裸事件。第二次 append 失败时不发布最终
  transcript row，只发布通用 conversation-level `materialization-pending` 状态，且阻塞该会话后续事实
  publication。恢复补齐 receipt 后再发布原 batch。重连读取也以同一“连续 receipt 齐全”判据确定
  published-through seq，不靠内存标记。
- app 专用事件由 surface 自己订阅其命名空间；主 app 只认通用 envelope 与 presentation descriptor。
- 已冻结进 v1 的**全部插件领域事件**不能删除、改名或改义，包括但不限于
  work/subagent/team/context、`memory.injected` 与 `artifact.*`。其 codec、TypeScript 领域类型与投影
  实现迁回所属插件；core 的事件读取器只保留通用信封与未知事件逃生舱。迁移插件注册 legacy codec
  后继续生产和重放完全相同的 wire bytes，直到下一协议主版本。
- 历史重放在插件缺席时必须保留未知事件并通用降级，不能丢弃会话事实。

### 15.1 旧事件投影物化

现有 v1 插件事件有一部分只存领域 payload，模型投影仍靠 core 内的 switch。不能把 switch 删掉后直接
“未知事件降级”，否则旧 work/subagent/member 文本会从模型上下文消失，遮蔽历史的 summary 也可能
失效。迁移采用追加式物化：

1. 对应插件提供独立 `compat.entry`，包含旧 codec/projector；它属于插件包，不进入 core/host；
2. compat migrator 读取属于该插件的**每一个**旧事件，生成通用 `projection.materialized` 事件，记录
   target seq、原事件摘要、projector 版本，以及完整 `operation | none`；不重写 EventStore，不能只为
   “有文字”的事件出 receipt；
3. core 的通用 replay 先按 target seq 建物化索引，再在原事件位置应用完整 operation 或确认 none；物化事件
   自身不在尾部重复进入模型；任何 core 不认识的旧事件若没有逐事件 materialization，统一 fail-closed，
   因为 core 已无权猜它过去是否模型可见；
4. compat entry 在包已信任后可运行，**不受 enabled 开关控制**，但拿不到工具、后台服务、网络或
   AppEffect 注册面；运行完成后写逐会话 receipt；
5. 未完成物化时可停用行为贡献，但不得卸载/撤销所需 compat 包。若包已不可用，受影响会话必须
   fail-closed 并提示恢复插件或导入 compat capsule，禁止悄悄继续并改变模型历史；
6. 新协议事件天然携带 operation/none 判定；旧日志中每个未知插件事件都已有逐事件判定后才算物化完成，
   此后可以删除插件，历史仍可字节等价重建。

host 不靠代码表识别 legacy owner。只有验证通过的发行 ownership catalog 或 portable ownership proof
可以把精确 `eventType → {pluginId, compatDigest, compatVersion}` claim 追加到平台 EventStore registry
stream，并从该流派生通用索引；DocStore 若存在只可作可重建缓存，不是事实来源。随后发现的 manifest
只与既有 claim 做 owner+digest/version 对账并提供 capsule，绝不创建 claim。对账冲突拒绝，不按发现
顺序覆盖。索引项是 append-only 的协议历史 tombstone：不能按当前 session
refcount 删除或让出事件名；至少保留到未来协议主版本明确终止整个 v1 日志导入兼容窗口。卸载插件后
仍保留 owner package id、compat digest/version 绑定，新候选永远与历史 tombstone 冲突。纯 capsule
二进制 MAY 在本机已知日志均物化后移出热目录，但日后导入旧日志时只能请求原 tombstone 指定的受信
digest（或经显式字节等价认证追加到该 owner 的 digest），不得让另一插件重解释。插件包缺席时，host
用该索引指出所需 package/capsule digest；导入了从未见过且不在索引中的旧类型时，只报告 unknown
event type 和需要受信 compat capsule，不猜 package。core 与 host 源码均不得含官方
event-type→plugin 映射。

claim 的权威来源不是“本机先发现谁”。官方 v1 所有权只能来自发行签名的
`legacy-ownership-catalog`；会话/备份导出必须携带其引用到的 ownership proof 与签名链，fresh import
在解析事件或 discovered installed manifest 前先验证/合并 proof。installed manifest 即使获用户批准，
也不能单凭自报 `ownedLegacyEventTypes`/tool ids 创建或覆盖历史 claim；它只能提供与既有 proof
owner+digest 匹配的 capsule。没有可验证 proof 的第三方旧日志保持 unknown/fail-closed，不能以本机
插件安装顺序猜 owner。由于新插件只能写新 namespaced extension，它也不能合法地产生新的裸 v1
legacy 类型来制造既成事实。

同一规则覆盖冻结通用 tool call/result 中只有裸 tool id、没有 owner/display snapshot 的旧记录。迁移
经验证的发行 catalog/portable proof 把 `toolId → {ownerPluginId, presentationCompatDigest}` claim 写入同一
append-only registry stream；manifest 仍只对账。core 自带工具记为 platform owner。A 卸载后 B 仍不能复用 A 的 legacy tool id，
否则晚导入日志会被重解释。新 extension 事件或已带 owner/display/uiPresentation receipt 的记录不依赖
这个索引，但索引仍为历史导入保留到 v1 窗口结束。未知且从未登记的 tool id 只做通用 unknown-tool
降级，不猜 owner。

迁移后仍继续产生的冻结事件也走上述两阶段受控写入，不得以“这是新写入”改 event value。若一次业务
操作产生多条冻结事件，先追加原事件批次并取得连续 seq 区间，再按 offset 生成 receipts；任一 receipt
未持久化，整次 run 对模型侧都保持 pending，恢复器按 seq+digest 补齐后才能继续。

materialization receipt 的身份是 `{receiptKind, sessionId, targetSeq, targetEventDigest}`，其中
`receiptKind` 区分 model projection 与 UI presentation。同一身份重复追加只允许 canonical bytes
完全相同；若 operation/none、projector 版本或 canonical digest 任一不同，通用 replay 必须报告
`PROJECTION_MATERIALIZATION_CONFLICT` 并 fail-closed，绝不按“最后一条赢”选择历史。target digest 与
实际事件不符的 receipt 同样无效并触发诊断。

会话 fork/导入若改变 seq，不能原样复制旧 receipt：通用会话层先为所有复制记录建立完整
`parent seq → child seq` 映射，再执行两类身份无关转换：

- generic receipt 重绑定 sessionId/targetSeq；operation 中所有 seq-bearing 字段也按映射重基准化，首版
  至少覆盖 `replace.replacesThroughSeq`。role/content/slot/audience/none、presentation 与 compat digest 保持；
- 新 extension 事件内联的 generic modelProjection 若含 replace，同样只重写
  `replacesThroughSeq` 并重算 event digest/引用它的 generic receipt；插件 payload 不解释也不改。

冻结插件事件 value bytes 一个字不改；它们的 replace 边界只存在于可重写的 generic materialization
receipt。映射缺口、重复 target、无法映射的 boundary 或 digest 不符时 fork fail-closed，不产生半个
子会话。保序导入可保留 seq，但仍重新校验所有 receipt identity。compaction replace 的 fork 对照必须
证明父/子模型历史内容与遮蔽边界行为等价，而不是只验证 receipt 能解析。

compat capsule 只含插件拥有的纯 codec/projector 与摘要，不含 host wrapper。禁用与“历史读兼容”是
两条生命周期：前者控制新行为，后者只负责把已经记录的事实重建出来。

### 15.2 受信历史物化的实施顺序

§15.1 不允许以“当前 generation 的在线 projector”作为过渡层。实现必须按下面六片顺序推进；前一片的
持久事实与失败语义未 Wire，后一片不得先删除 fallback：

1. **R1 / Core 通用语义**：定义闭合的 `modelProjection`、`uiPresentation` 与两类 materialization
   receipt，统一 target event canonical digest、索引、冲突、pending、回放和 fork/import 重基准化；
   已物化记录不得查询 projector registry。
2. **R2 / 声明式 compat 解释器**：capsule 继续只含数据；通用 DSL 只允许 exact event、own-property
   JSON Pointer、闭合条件、字段复制与显式 `none`，禁止 import、函数、模板正文和任意代码。
3. **R3 / 发行 authority**：离线签名 catalog 把 exact id 绑定到 owner/version/digest，平台在 discovery
   前验签并追加到持久 registry；manifest 只对账，installed 自报不能创建 claim。
4. **R4 / 可恢复 materializer**：在 enabled/activation/generation 之外，以 claim + capsule + SessionLog
   生成 model/UI receipts；缺包、缺 proof、缺 receipt、摘要或 identity 冲突均 fail-closed，publication
   只在整批 receipts 齐全后推进。
5. **R5 / owner 资产**：各 owner 发布完整声明式规则与发行 claim；model 与 UI 规则分别穷尽每个旧事件，
   包括显式 `none`，不得复用当前在线 projector。
6. **R6 / 消费方收口**：CLI、Host、App 改为只读内联判定或持久 receipts；真实发行 Wire 覆盖
   active/disabled/revoked/uninstalled 后，才删除 owner import、依赖和旧 fallback。

External Agent CLI replay 是这条顺序的首个完整消费者，逐片文件、Red→Green→Wire、变异与删除终止
判据见 `diagnostics/external-agent-cli-replay-materialization.md`。R1 是第一实现片，只改 Core 通用协议与
会话层；不得同时改 External、CLI、Host 或 plugin runtime，也不得用在线 contribution 抢跑。

## 16. 依赖、启用与失败传播

插件依赖图来自清单，不从 `package.json` 依赖照抄。每条依赖声明语义版本范围与 required/optional：

- 环或缺少 required 依赖：相关强连通分量全部拒绝激活，并逐项说明；
- optional 缺失：插件按声明的降级状态激活；
- 依赖停用：消费方先 draining，再按逆拓扑停用；
- 依赖重启：不得自动恢复消费方，除非其激活事务完整重跑成功；
- 两个插件贡献同名全局资源：冲突双方都不接纳，不按加载顺序覆盖。

能力状态只有一个计算源：插件目录 + 部署策略 + 用户偏好 + 依赖结果 + 配置完整度。app、工具装配、
提示词和后台服务都读这同一个结果，不得各算一次。

## 17. 激活事务与错误语义

一次插件激活先写入隔离的 staging registrar；`activate()` 完成、声明对账、依赖与配置校验全部通过
后才原子发布。失败时逆序 dispose staging 内容，不允许“工具进了、控制面没进”的半激活状态。

插件权威状态枚举只在 `@topos/plugin-contract` 定义：

```text
discovered → approval-required → disabled → activating → active
            incompatible          ├→ migration-pending
            unavailable           │          └→ degraded
                                  └→ failed
active/degraded ─→ draining ─→ disabled | disabled-with-leaks
```

`incompatible` 表示协议或安全关键声明不支持；`unavailable` 表示平台能力或硬依赖不满足。app 只投影
这份枚举，不另造同义状态。`migration-pending` 表示必需旧源或 receipt 尚未齐全，此时不得执行行为
activation；它不改变用户保存的 enabled/disabled 偏好。每个非 active 状态都有机器码、原因与下一步，
不用空数组伪装成功。

## 18. 全部现有插件的迁移归属

实施前必须生成并签入 `migration-ledger.md`。它不是概览表，而是由源码扫描起草、人工核对的逐引用
验收账：每一行包含旧文件与符号、当前所有者、目标插件、目标公共原语/extension slot、行为对照
用例、旧调用点删除证据、配置迁移与目标平台。任何插件只有在属于它的所有 ledger 行都关闭后才算
迁移完成；“已有 manifest/activate”不能作为完成判据。external-agent、assistant-channels、desktop-pet
等宿主逻辑较多的插件同样逐行拆账，禁止用一项总任务吞掉。

### 18.1 当前平台三包的物理搬迁面

下面是必须搬走的已知代码族，不是完整清单；`migration-ledger.md` 用 AST/import/领域字节扫描补齐每一
个符号。目标不是保留薄 wrapper，而是把实现文件、测试和所有权一起迁入对应插件。

| 当前位置                                                                           | 已知插件代码                                                                     | 目标                                                                                                          |
| ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| core `plugin/**`、`composition/kernel-plugin-contrib.ts`                           | 旧 manifest/trust/control 与 generic plugin contribution 实现                    | `plugin-contract` / `plugin-runtime`；core 不承载 loader/runtime                                              |
| core `protocol/work.ts`、`subagent.ts`、`member.ts`                                | work/subagent/team 的 wire codec 与类型                                          | 对应插件的 legacy codec；core 只留 envelope                                                                   |
| core `protocol/events.ts`、`session/types.ts` 中全部插件分支                       | work/subagent/team/context、`memory.injected`、`artifact.*` 等事件联合与投影输入 | 各所属插件的 codec/compat；core 只留 envelope 与封存 operation/none                                           |
| core MCP requirement/configuration、tool/summon/model-purpose 闭合枚举             | `mcp`、`skill`、`team`、`image-generation` 等插件领域成员                        | 插件 manifest/slot 自描述；core 使用开放、不透明 extension key                                                |
| core scope/home 里的 memory/work/skills/workflows/teams/library 目录字段           | 插件专属目录布局与路径语义                                                       | 各插件通过通用 path/doc/blob seam 管理自己的命名空间                                                          |
| core `image-describe-port.ts`、`image-gen-port.ts` 等具名模型端口                  | 图像理解/生成插件的模型用途与调用形状                                            | 通用模型端口 + 插件自有请求/响应 adapter；core 不保留具名 image slot                                          |
| host `run-wiring*`、`run-agent-extensions.ts`、`host-capabilities.ts`              | 具体工具、提示词、扩展、模型槽与开关                                             | manifest + 插件 activation                                                                                    |
| host `external-*`、`team-*`、`work-*`、`memory-*`                                  | 外部 agent、团队、工作项、记忆领域服务                                           | 各插件 runtime；跨插件协作用 extension slot                                                                   |
| external-agent `ProcessSupervisor` 类型/实现 + host 反向 import                    | 被单插件拥有的伪平台长进程能力                                                   | identity-neutral 类型进 node-api、host Node backend 具体化；MCP/external-agent/pet 三方消费，exec.runner 不变 |
| host `mcp-*`、`connectors/**`、`assistants/**`                                     | MCP、连接器、渠道配置、飞书消息接收/发送、队列、投递与 provider wrapper          | mcp/assistant-channels/provider 插件 runtime；飞书消息实现归 `connector-feishu`                               |
| host `library-*`、`skill-*`、`app-theme-*`、`plugin-diagnostics.ts`                | 资料库、技能、主题、自动化诊断 RPC                                               | 对应插件 control/background/diagnostic contribution                                                           |
| app `features/memory`、`mcp`、`connectors`、`external-agent`                       | 具体插件页面、store、port、文案                                                  | 对应插件隔离 surface bundle                                                                                   |
| app `features/library`、`skill-catalog`                                            | artifact/skill 的页面、命令与模型                                                | 对应插件 surface；app 只留通用 slot                                                                           |
| app `conversation/**/activity` 与 `transcript-{work,subagent,member,artifacts}.ts` | work/team/subagent/artifact 的 reducer、视图与转录解析                           | 通用 descriptor projector 或插件 transcript-card surface                                                      |
| app `composer/DesktopPet.tsx`、`pet-*`、preferences 中宠物代码                     | desktop-pet 动画、状态、设置和交互                                               | desktop-pet composer/settings surface + companion executable                                                  |
| app `plugin-surfaces.ts`、插件 lazy overlay 与插件专属路由/命令                    | 静态 surface 表与页面装配                                                        | catalog 驱动的通用 surface host                                                                               |
| app command palette、slash picker、settings index 中插件条目                       | 插件专属入口与 action handler                                                    | manifest `appActions` + 插件 surface/control                                                                  |
| app capability/connector command maps、tool label/icon maps、host DTO 中的插件字段 | 插件名称、图标、工具参数与控制方法解释                                           | manifest metadata、闭合 presentation atoms 与不透明 control handle                                            |
| `@topos/ui/process-names.ts`、`surface.ts` 等 manifest-free shared 代码            | tool 名称/文案表、team/external-agent 等插件 DTO 与 slot                         | tool display/presentation descriptor 回插件；领域 surface API 回所属插件                                      |

**专家包资产格式的例外（§23.4 裁决，硬切 C6 补记）**：专家包清单的 `expertType: team` / `teamInfo`
是随仓分发的第三方资产格式（workbuddy 清单），不是 Team 插件的领域状态。core 的清单解析与它的用例
（`expert/package.ts` 及 `test/expert/{package,roster,package-avatar}.test.ts`、`test/node/expert-package.test.ts`、
`test/composition/expert-package-definitions.test.ts`、`test/protocol/summon.test.ts`）保留这个词，进 Team
领域字节门禁的白名单；平台只经 `expertPackageShapeOf` 把它映射为召唤目录里中性的「一组」（`group`），
带名单的包如何协同由声明 `packageGroups` 的召唤提供方解释。若将来需要把这一格式也迁出，需要
「专家包格式扩展」原语，另立裁决。

文件名改变不等于完成。若搬迁后 app/core/host 中仍保存相同领域状态机、字段解释或用户文案，ledger
行不得关闭。反过来，工作区、会话、通用 composer、主题引擎、窗口管理等平台本身的容器继续留在
平台包，但它们只能处理 capability schema 与不透明句柄，不能理解是谁在调用。

| 插件                | 主要迁移内容                                                      | 插件间依赖/平台能力                           |
| ------------------- | ----------------------------------------------------------------- | --------------------------------------------- |
| work                | 工具、提示词、AgentExtension、工作账本、executor 槽               | 提供 work executor 槽                         |
| subagent            | 工具、事件、AgentExtension、子运行生命周期                        | 消费 work executor 槽                         |
| team                | 工具、事件、AgentExtension、控制面、route surface                 | 消费 work；复用 subagent 契约但不强制运行依赖 |
| workflow            | 工具、提示词、来源、执行体                                        | 消费 work executor 槽                         |
| memory              | 工具、拦截器、存储协调、两个模型槽                                | 平台模型端口                                  |
| context             | spill/read 工具、压力拦截器、压缩策略                             | BlobStore 与模型上下文事实                    |
| artifact            | 工具、输出收录拦截器、资料库控制面与 presentation                 | preview、工作区写根                           |
| skill               | Skill 工具、安装控制面、来源与提示词                              | 文件选择/上传平台能力                         |
| app-theme           | 外观工具与设置 surface                                            | app `appearance.read/write`                   |
| image-understanding | 工具、识图模型槽、向 Wiki 可选槽贡献可用性（仅 manifest 关联）    | 受限附件读取、模型端口                        |
| image-generation    | 工具、生图模型槽与生图协议适配器                                  | 通用模型绑定资源、BlobStore、写入审批         |
| mcp                 | 工具聚合、用户级服务、控制面与 settings surface                   | 进程监督、网络策略                            |
| wiki                | 工具、提示词、控制面与 route surface                              | 可选图像理解服务槽                            |
| automation          | 调度后台服务、工具、控制面、route/diagnostic surface              | 运行调度与通知能力                            |
| assistant-channels  | 用户级监听、投递、控制面与 settings surface                       | 提供 channel provider 槽                      |
| desktop-pet         | composer surface、独立按平台 companion executable、宠物目录与工具 | 通用进程监督；不经过 app/desktop 插件 API     |
| external-agent      | 进程监督、工作区管理、委派执行体与 route surface                  | 消费 work executor 槽                         |

现有八个 provider 包全部迁移 `toposKernel` → `toposPlugin`：

- connector：canva、feishu、github、netease-mail、notion、tencent-meeting；
- assistant channel：wecom、weixin。

`@topos/connector-feishu` 是一个 manifest-bearing 垂直插件，可同时向 MCP connector 槽和
assistant-channels 的 channel provider 槽贡献实现；当前 host `connectors/feishu-*` 的消息认证、队列、
接收与投递代码全部迁入该包，不因它已有 connector 身份而留在 host，也不另造第九个中央 wrapper。

assistant-channels 的进程级运行时由一次 `activate()` 闭包创建：background contribution 负责启动和
异步回收唯一 `ConnectorManager`，control、run 与 tool contribution 只捕获该闭包，不在 Host 建立领域
资源表。`connector_send` 的运行级配置由 run contribution 从同一管理器物化；九个 `connector.*`
方法只经通用 `plugin.call` 到达 control。自动化插件只写入和取消确定性的待投递请求，消息通道插件
负责读取会话结果、入队、重试及不可用状态落盘，因此投递状态机与实际发送端保持同一所有者。
Host 只提供通用 Agent、工作区、模型、扩展槽与存储端口，并按 capability 状态启停后台贡献。

### Automation 调度健康记录的所有权

进程心跳与调度推进是两份不同事实，必须分开落盘：

- core 的 daemon 心跳最终只回答进程生命周期、监管方式与事件循环是否仍在推进；
- Automation 在用户级插件目录维护 `scheduler-health.json`，记录启动时刻、最后完成轮次、
  调度间隔与终局状态，并由插件自己的判据判断是否停滞；
- 迁移按“插件记录先双写 → Automation 探针切读插件记录 → 删除 core 的
  `lastScheduledEpochMs` / `scheduleIntervalMs` / `schedule-stale`”推进。双写只允许作为迁移步骤，
  最终不得保留两份调度真相；
- 记录属于用户作用域，因为任务定义、运行记录与能力启用状态都属于用户作用域。路径为
  `<home>/users/<userId>/automation/scheduler-health.json`，不得占用平台级 daemon 健康命名空间。

本阶段不为插件新增通用“健康服务”平台原语：当前只有 Automation 一个真实消费者，新增公共
接缝会把插件领域重新包装进平台。调度循环与记录写方已经一并迁入 background contribution；
Host 不再创建循环、注入起搏器、写调度记录或按拍读取 Automation 能力状态。
Automation 后台贡献还负责在通用 daemon 心跳启动前捕获上一轮终点，并安装合并进程健康与
插件调度健康的状态探针；Host 不再 import 或注册任何 Automation 健康对象。

这些 provider 改为向对应插件拥有的扩展槽贡献实现；host 不再给 core 注册面叠 wrapper。随
`@topos/plugin-skill` 分发的 `create-topos-plugin` 技能也必须同步改写，否则产品会继续生成旧协议。

## 19. 迁移顺序

### 第 0 阶段：先立门禁与夹具

建立依赖扫描、插件 id 扫描和“新增夹具插件不改平台五包”的黑盒基线。门禁先红，避免迁移过程中
继续扩大旧路。

### 第 1 阶段：统一描述符、目录和激活事务

让 bundled/installed 两个来源都能进入同一 loader，先迁移一个无 UI、无后台服务的简单插件验证。

### 第 2 阶段：host 原语与插件间扩展槽

补齐控制、生命周期、AgentExtension、后台服务、模型槽和扩展槽；迁移 work 作为依赖地基，再迁移
无专属页面的能力。

### 第 3 阶段：app surface 与原生能力代理

完成 UX 前置稿后实现隔离 surface、消息能力和壳能力代理；迁移 wiki/team/automation/MCP/theme/
desktop-pet/external-agent 等有界面的插件。

### 第 4 阶段：切流与删旧路

所有插件通过新路后，一次删除旧能力表、静态 surface 表、具名控制路由和运行时 UI 主 realm 导入。
不得长期保留“旧插件还能跑”的双轨。

### 第 5 阶段：分发与真实产物验收

生成 bundled catalog，校验依赖闭包与目标平台原生资产；在 CLI、macOS 桌面和 Windows 产物上各用
至少一个 bundled 插件和一个 installed 夹具插件端到端验证。

同一 app 产物还必须分别连接 local-host 与 remote-host 测试服务器跑同一组插件目录、控制面、
surface 和重连契约。browser-only 不在本 change 的实现或验收范围。

## 20. 门禁与验证

### 20.1 静态门禁

- core/host/app/cli/desktop 的**整棵包目录**禁止依赖任何带 `toposPlugin` manifest 的具体业务插件或
  connector/channel provider，覆盖源码、测试、gallery/story、fixture、构建脚本、Vitest alias、类型
  声明与 package metadata；允许依赖四个不带 manifest 的稳定平台 API 包；具体 bundled 选择只允许
  出现在 `distribution/topos-plugin-bundles.json`；
- `@topos/plugin-{contract,runtime,node-api,ui-api}` 与上述五包生产代码静态加载的 manifest-free
  workspace 代码/类型依赖闭包，以及构建脚本、metadata、发行 staging 可达的 manifest-free 资产闭包，
  同样执行 AST、领域字节、单消费者和删插件构建门禁；不得作为 shared/shared-assets 洗码层；
- 对保护集合中**所有保留和新增**的导出逐项证明零插件固有职责或至少两个独立真实生产消费者；
  “现存 API”“可能复用”与测试 fixture 都不算证明；
- core/host/app/cli/desktop 禁止出现官方插件 id 枚举；平台单元测试只用仓外 synthetic fixture，官方
  插件 gallery 与契约测试位于插件包或独立架构验收包；
- 禁止 `CAPABILITY_BLOCKS`、`PLUGIN_SURFACES`、`builtinControls` 兼容别名复活；
- 插件包必须有合法 `toposPlugin`；
- 插件运行时代码只能从批准的插件 API 入口 import 主机能力；
- surface 产物禁止 bare import 主 app 私有模块；
- core 禁止重新出现 manifest ledger 中**任一插件**的领域 codec、联合类型、闭合枚举、配置 schema、
  路径字段与投影分支；门禁字典至少覆盖 work/subagent/team/context、memory/artifact/MCP/skill/
  image-generation 及 scope/home 中的插件目录；
- bundled 插件禁止把 Workspace/Session/Run context 保存到模块全局，且作用域失效测试必须通过。
- 最终产品只允许精确 `plugin-catalog` payload root 含插件字节；platform root、host/CLI bundle、app
  assets、desktop sidecar 目录、platform node_modules、d.ts 与 source map 均不得含插件实现。

### 20.2 契约夹具

在平台五包之外的独立架构验收包建立测试专用“全能力 synthetic 插件”，覆盖：工具、提示词、事件、
拦截器、AgentExtension、控制调用、后台服务、模型槽、插件间服务、presentation、route surface 和
停用。测试把它放进临时目录，不改任何宿主清单，然后断言全链路可用；夹具 id 不得复用官方插件。

### 20.3 对照与变异检验

- 每个现有插件在迁移前冻结行为契约，迁移后跑同一组外部行为断言；
- 逐个删掉描述符中的声明，确认未声明贡献被拒；
- 改坏 disposer，确认停用测试红；
- 让 app surface 尝试读 parent DOM/控制凭证，确认失败；
- 从 catalog 漏复制一份依赖，确认打包验证红而不是运行时静默缺能力；
- 给 core/host/app/cli/desktop 加一个具体插件 import，确认架构门禁红；
- 让同一 app 在 local-host 与 remote-host 间切换，确认没有插件专属分支且旧句柄失效；
- 变异完成后逐字节还原实现。

## 21. 被否决的方案

### 只生成现有中央表

生成 `CAPABILITY_BLOCKS`/`PLUGIN_SURFACES` 能减少手工编辑，但保留了多张事实表与两套生命周期，
只是把侵入藏进生成器。否决。

### 继续区分“官方能力块”和“第三方插件”

两者同进程、同信任级，能力差异来自装配路径而非真实安全边界。继续分流会永久保留本次问题。
否决。

### 把任意 React 模块 import 到 app 主 realm

零侵入能做到，但插件获得主页面全部权限，且无法可靠卸载。闭包、CSP 与一次性票据都不是 realm
隔离。否决。

**修订（2026-10-13）**：对**非内置来源**仍然否决；对 bundled 插件由 §23.30 改为接受，前提与代价写在那里。
上面那句「闭包、CSP 与一次性票据都不是 realm 隔离」原样成立——§23.30 正是因此把 embedded 定为完全信任，
而不是把 port 当成边界。

### 让 core 认识每一种插件领域接口

把 WorkExecutor、ConnectorProvider 等重新搬进 core 会造成反向依赖或影子类型。改用插件拥有的
扩展槽。否决。

### 让 host 暴露任意 service locator

会绕过清单、作用域与最小能力原则，最终重新形成隐式耦合。否决。

## 22. 已知代价

- 所有现有插件都要重写入口与装配，短期 diff 很大。
- 隔离 surface 需要消息协议，复杂页面的开发体验不如直接 import React 组件。
- 插件间槽把一部分编译期错误移到激活期，必须靠清单校验与契约测试补回。
- ESM 顶层副作用不能真正卸载，彻底卸载仍可能需要重启。
- 冻结协议中的旧事件名与 wire bytes 兼容义务仍会保留；其领域 codec、TypeScript 类型与投影实现
  全部迁回所属插件，不留在 core。

这些代价都比“每加一个插件就修改平台五包并维护多张中央表”更可控，并且能被明确测试。

## 23. 硬切裁决（2026-10-07）

迁移进行到 26 个对象关闭 17 个时，剩余工作量按原打法预估约 100–180 亿 token。拆解后发现最重的
几块（旧 `toposKernel` 轨的平滑切流、v1 授信账本迁移、旧插件 compat 物化、冻结 v1 事件的历史回放）
服务的是两类事实上不存在的使用者：全仓唯一的 `toposKernel` 包是测试夹具
`packages/topos-core/test/node/fixtures/kernel-plugin-smoke`，没有任何第三方旧插件；产品方明确旧会话
不需要继续可读。据此做出以下三条裁决，**凡与本节冲突的前文条款以本节为准**。

### 23.1 旧 `toposKernel` 轨整块删除，不做迁移

- 不实现 installed 批准状态机与通用 management RPC（原 K3.1 / N1、K7 / N2）；
- Host 的 `kernel-plugins.ts`、`kernel-trust.ts`、旧命令来源、`/plugin-asset`、五条 `plugin.kernel.*`、
  `pluginTrust` 注入，App 的 `KernelPlugin*` 一族与同 realm `loadPluginSurfaces()`，Core 的旧
  manifest/trust/loader/discovery/registrar 与旧导出**直接删除**；`commands.ts`、`control.ts`、
  prompt flag 校验、`registerModelVisibleEvent/registerRunInterceptor` 等纯原语保留稳定出口；
- `<home>/users/plugin-trust.json` 不读、不迁移、不写。

### 23.2 非内置插件安装路径暂停：只认发行 catalog

- `<TOPOS_HOME>/plugins/` 不再参与 discovery；运行时只装 `distribution/topos-plugin-bundles.json`
  选中的 bundled 插件。§9.3、§9.4 中 installed 授信/批准/启用分离的条款暂停执行；
- 不变量 5「来源不改变能力语义」因只剩一个来源而自动成立；§19 第 5 阶段「一个 installed 夹具
  插件端到端」改为只验 bundled；
- 未来真有第三方插件时另立 change 设计安装与授信，不在本 change 预留半成品。

### 23.3 协议主版本抬到 v2，旧会话不再读取

- `PROTOCOL_MAJOR_VERSION` 抬为 2。会话日志本身没有版本字段（拒收只发生在线上帧解码），因此
  **v2 会话改写入新的存储目录，旧目录不再被列出或读取**：不写版本头事件、不改 seq，App 不新增
  界面状态；旧数据留在磁盘上不删除（2026-10-07 用户裁决，见 `diagnostics/hardcut-b1-protocol-v2.md`）；
- 堆叠分支上的开发期会话可丢：v2 不必等 C 阶段各插件事件迁完再生效；
- 因此 §15 中「冻结 v1 插件事件写出完全相同 bytes / 不能删除、改名或改义 / legacy codec 直到下一
  协议主版本」与 §15.1、§15.2 的受信历史物化（R2–R6、compat capsule、ownership proof 的历史用途）
  **整体撤销**。
- 各插件 v1 解释层（v1 codec、canonical fallback `legacyNativeEntryOf`、插件工具的 legacy v1 展示
  fallback、`memory.injected`、历史 compat 物化链）一并删除。**仍有当前写入方的领域事件**
  （`work.*`、`subagent.*`、`member.*`、`compaction.*`、`context.pressure`、`artifact.*`）不在 B1 删，
  由 C 阶段各 owner 改写成 `plugin.<pluginKey>.*` 扩展事件后再删 Core 类型；External Agent 当前事件的
  回放解释与 `run --agent` 归 C8；平台工具（`Read`/`Bash` 等）的展示 fallback 保留；
- §15 中面向**当前会话**的规则继续有效：新事件走 `plugin.<pluginKey>.*` 命名空间并携带封存的
  `modelProjection`；当前会话所需的 materialization receipt 与 publication gate 保留；
- CLAUDE.md「协议 v1 已冻结」一句随 v2 落地的那个切片同步改写。

### 23.4 其余裁决（2026-10-07 用户裁决）

- ~~**Desktop Pet（C9）本轮延后**：台账该行保持「待迁出」并列入已知欠账；D1 的删包终验跳过它。
  通用插件窗口能力、透明叠加实证与 signed companion 留待另立 change；~~
  **用户裁决（2026-10-11）：丢弃桌宠特性，C9 取消。** 不做通用插件窗口能力、透明叠加实证与 signed
  companion，也不迁出；插件包与五平台包里的全部残留整块删除，台账该行记为「已移除」。用户盘上已有的宠物
  数据与偏好保留、不读、不迁移。界面初稿与实现记录见 §23.28；`diagnostics/hardcut-c9-d1.md` 的 C9 部分随之作废；
- **`<ws>/work/` 旧工作项**中的裸 `subagent`/`member` assignee 不兼容：读到即给出明确错误、不执行、
  不迁移；
- **CLI `TOPOS_TEAM` 删除**，不改名；召唤改由插件经开放召唤引用提供；
- 专家包格式的 `expertType: team` 保留为资产格式，进白名单，理由补记 §18；
- 安装路径删除后 `plugin-runtime` 的 installed 管线（staging/discovery/lifecycle/policy）随 A4 删除。

### 23.5 关闭判据与流程

台账一行改为「关闭」的判据收敛为四件：平台五包静态引用为零、删该插件包后全仓构建通过、
空 catalog 用例通过、所有者包内行为用例通过。变异检验只用于新增的门禁与安全逻辑；纯删除切片以
删包构建作为证据。切片顺序与预估见 `tasks.md` §10。

### 23.6 A2 插件页 UX 初稿（S-PLUGIN-A2，v2，2026-10-07，初稿）

切片 A2（`tasks.md` §10.2）删除旧管理面后，「插件」页的「插件」页签正文只剩两组：**可配置的插件**
（`PluginCatalogPane`，原组头「已安装插件」）与**内置插件**（`CapabilityPane`，组头不变，退役归 D1）。
新增的可见元素有两样：插件贡献但未生效的斜杠命令，从旧组的散卡迁入**提供它的那张插件卡**；命令列表
读取失败时的明确错误态。诊断见 `diagnostics/hardcut-a-kernel-track.md` §2.4。

状态：**UX 初稿 v2 · 2026-10-07 · 未经用户确认**。v2 替代同日的 v1（提交 `c1c1b270`），变更原因是主会话对
v1 七条未决问题的裁定：理由按显示名称展示、下一步只指向现存动作、补「内置插件」组挂载与读取失败两类帧、
目录组组头改写。设计源 `assets/plugin-page-after-kernel-removal-v2.html`（直接 `<link>` 真实 `tokens.css`，
零颜色字面量；暗色档由 `:root[data-scheme='dark']` 承担），PNG 由无头 Chrome 在标注尺寸下渲染
（`?frame=empty|rejected|builtin|error|compare&theme=light|dark[&width=narrow]`）。示例插件名、命令与理由
均为虚构，不含真实插件标识、路径或凭据。

| 屏幕编号        | 内容                                       | 图片                                                                     |
| --------------- | ------------------------------------------ | ------------------------------------------------------------------------ |
| S-PLUGIN-A2-01  | 全部生效（缺省态）                         | `assets/ux-plugin-page-a2-v2-empty-light.png` / `…-empty-dark.png`       |
| S-PLUGIN-A2-02  | 有未生效命令，提供方在「可配置的插件」组   | `assets/ux-plugin-page-a2-v2-rejected-light.png` / `…-rejected-dark.png` |
| S-PLUGIN-A2-02N | 同上，390px 窄窗口                         | `assets/ux-plugin-page-a2-v2-rejected-narrow.png`                        |
| S-PLUGIN-A2-03  | 修改前后局部对照（标注 1–6）               | `assets/ux-plugin-page-a2-v2-compare.png`                                |
| S-PLUGIN-A2-04  | 有未生效命令，提供方只在「内置插件」组有卡 | `assets/ux-plugin-page-a2-v2-builtin-light.png`                          |
| S-PLUGIN-A2-05  | 命令列表读取失败                           | `assets/ux-plugin-page-a2-v2-error-light.png` / `…-error-dark.png`       |

![S-PLUGIN-A2-01 亮色：全部生效](assets/ux-plugin-page-a2-v2-empty-light.png)

![S-PLUGIN-A2-01 暗色：全部生效](assets/ux-plugin-page-a2-v2-empty-dark.png)

![S-PLUGIN-A2-02 亮色：未生效命令挂在提供方插件卡内](assets/ux-plugin-page-a2-v2-rejected-light.png)

![S-PLUGIN-A2-02 暗色：未生效命令挂在提供方插件卡内](assets/ux-plugin-page-a2-v2-rejected-dark.png)

![S-PLUGIN-A2-02N 390px 窄窗口](assets/ux-plugin-page-a2-v2-rejected-narrow.png)

![S-PLUGIN-A2-03 修改前后局部对照](assets/ux-plugin-page-a2-v2-compare.png)

![S-PLUGIN-A2-04 亮色：提供方只在「内置插件」组有卡](assets/ux-plugin-page-a2-v2-builtin-light.png)

![S-PLUGIN-A2-05 亮色：命令列表读取失败](assets/ux-plugin-page-a2-v2-error-light.png)

![S-PLUGIN-A2-05 暗色：命令列表读取失败](assets/ux-plugin-page-a2-v2-error-dark.png)

#### 消失的东西（S-PLUGIN-A2-03 标注 1–3）

「内核级插件」组头与警示图标、「批准并加载 / 停用 / 删除」三个动作及各自的二次确认、「需要重新启动」
结果条、无法读取的插件卡。§23.2 之后只剩随应用发布这一个来源，**没有任何「待批准」状态可画**；
也不新增替代入口——没有可执行对象的按钮不摆（`ux-design-principles.md` §5.4）。

#### 交互约定

- **入口**：不变。一级导航「插件」→「插件」页签。用户来这一页的典型动机是「插件里的某条命令没出现」。
- **主流程**：在提供方那张卡里读到「未生效的命令 N 条」→ 每行是 `/命令名` + 一句三段式理由 → 按理由去
  「内置插件」一组里停用冲突的一方（该卡上已有「停用」按钮，`CapabilityPane` 的 `data-capability-toggle`），
  或确认无需处理。段落是纯说明，**不带按钮**，不提供跨卡的「一键停用」。
- **归属（状态判据只有一处）**：`pluginCommands.rejected`，按 `pluginId` 分桶，穷举三档、按序判定：
  1. 提供方在「可配置的插件」组有卡 → 挂进那张卡（S-PLUGIN-A2-02）；
  2. 否则提供方在「内置插件」组有卡 → 挂进那张能力卡，位于说明之后、页脚动作之前（S-PLUGIN-A2-04）；
  3. 否则 → 「可配置的插件」组尾一张虚线「未归属的命令」卡。没有第四档，不丢弃任何一条。
     同一插件两组都有卡时只挂第 1 档那一张，**不在两张卡各画一遍**。
- **理由的显示名称**：core 的拒绝记录保留插件 id；**宿主/App 按当前 catalog 把 id 解析成插件显示名称**
  （`capability.title`）后再组成句子，界面上不出现包级标识。解析不到名称时一律写「未识别的插件」，
  **不得回落成 id**；该条同时按第 3 档落进组尾卡。
- **理由的文案**（由显示名称与拒绝种类组成，三段式；下一步只指向页面上真实存在的动作）：
  - 两插件撞名：「与「〈对方名称〉」冲突：两个插件提供了同名命令，因此都未生效。在下方「内置插件」一组中
    停用其中一个后，另一个插件的此命令即可生效。」每张卡写的是**各自的对方**，两句内容不同，不算同一份内容
    出现两次（§4.1），可以接受。提供方在「内置插件」组时，「在下方「内置插件」一组中」改为「在本组中」；
  - 与保留名撞名：「该名称已由「〈占用方名称〉」保留，系统无法判断应执行哪一项，因此未生效。如需使用此命令，
    请在本组中停用「〈占用方名称〉」。」（占用方能否得出见未决问题 1）；
  - 与内置命令撞名：「与内置命令重名，因此未生效。内置的「/〈名称〉」不受影响，仍可正常使用，无需处理。」
  - 声明不合法、同一插件重复声明：「该命令的声明不完整（〈问题〉），因此未生效；该插件的其余功能不受影响。」
    这一类**没有用户可执行的修复动作**（随应用发布的插件无法单独重装），见未决问题 2。
  - 冲突方被标为「固定启用」或「由部署策略管理」时它没有「停用」按钮；此时下一步只能指向另一方，若两方都
    不可停用则见未决问题 3。
- **缺省态不摆标记**：全部生效时卡上没有任何段落、图标或「0 条」（S-PLUGIN-A2-01）。卡片原有状态文字不在
  本切片改动范围内。
- **读取失败（S-PLUGIN-A2-05）与「全部生效」必须可区分**：命令列表读取失败**不得**落成空表。页签正文顶部
  出现一条错误提示（`role="alert"`），三段式：「无法确认插件命令是否生效 / 读取插件命令列表时未收到有效
  响应，因此本页暂时无法列出未生效的命令，输入框中的插件命令也暂不可用 / 请点击「重试」；如仍失败，请重新
  启动 小搭。」带「重试」按钮。判据：失败 = 本次读取无有效结果（错误或非法响应）；全部生效 = 有效结果且
  `rejected` 为空——两者在 App 状态里是两个不同的值，不得共用空表表示。重试进行中按钮禁用并显示「正在重试」；
  成功后提示消失、段落按结果出现；仍失败则提示保留。若此前已有一次成功结果，失败时**保留上一份**并在提示中
  说明「以下为上一次读取的结果」，不以空表覆盖。
- **空态**：「可配置的插件」组无可显示插件且无落入该组的未生效命令 → 整组不出现（现状）；只有组尾卡时组出现。
- **加载**：命令表随启动拉取，到达前不画占位——段落是偏离缺省时才有的附加说明，不是主内容。目录变更
  （`catalog` 信封）与能力启用/停用成功后重拉，段落原位替换。
- **禁用**：已停用的插件不参与命令校验，卡上只有既有的「已停用」文字，不出现段落。
- **运动**：段落与错误提示的出现/消失源于数据刷新而非用户展开，**不做补间**；`prefers-reduced-motion` 下
  行为相同，因此不适用三帧（§3）。
- **颜色与形状**：段头是三角形描边图标 + 文字「未生效的命令」+ 条数；错误提示是圆形叉号 + 标题 + 左侧细边。
  `--tone-amber` / `--danger` 只给图标与细边，是第三重提示，不做彩色底。
- **键盘与读屏**：段落不可聚焦、不进入 Tab 顺序；卡内可聚焦的仍是原有的「打开设置」「停用」（S-PLUGIN-A2-02
  定时任务卡示出焦点环，不得被卡片裁切）。错误提示的「重试」位于提示内，Tab 顺序在页签之后、第一张卡之前。
  段落是带标题的 group，条目为 `<ul>`，命令名与理由在同一 `<li>`；命令名可选择复制。
- **窄窗口**：沿用 `repeat(auto-fill, minmax(300px, 1fr))`，390px 下单列；页边距取 `--space-page-inline` 在
  760px 以下那一档；错误提示的「重试」换到正文下方。
- **长文本**：理由**不截断、不折叠**（唯一产出，§1.2）；命令名 `overflow-wrap: anywhere`；目录卡不设高度
  上限；能力卡沿用既有高度上限与卡内滚动。
- **组头措辞**：目录组组头由「已安装插件 · 由插件目录提供，无需应用内注册」改为「可配置的插件 · 以下插件提供
  单独的设置页面；启用与停用请在下方「内置插件」一组中操作」——旧说明是实现视角，且两组都是已安装的插件，
  旧名称区分不了两组；新说明直接回答「在哪里停用」。能力块那一组以界面实际的「内置插件」为准，
  `control/rules/user-facing-copy.md` 中「能力」一组的说法已同步改正。

#### 验收映射

| 场景                       | 屏幕              | 亮/暗 | 宽/窄 | 行为与键盘/长文本证据                                                                            |
| -------------------------- | ----------------- | ----- | ----- | ------------------------------------------------------------------------------------------------ |
| 旧管理面消失，页签只剩两组 | S-PLUGIN-A2-01/03 | 亮/暗 | 宽    | 源码门禁：`src/` 无旧 RPC 前缀、旧组件名、旧资源协议；页面无旧组结构属性                         |
| 缺省态无标记               | S-PLUGIN-A2-01    | 亮/暗 | 宽    | 有效结果且无被拒命令时不存在 `data-command-rejected` 节点与错误提示                              |
| 挂到「可配置的插件」卡     | S-PLUGIN-A2-02    | 亮/暗 | 宽    | `rejected[{pluginId:'p1'}]` → `data-catalog-plugin="p1"` 卡内出现条目，且不在能力卡重复出现      |
| 挂到「内置插件」卡         | S-PLUGIN-A2-04    | 亮    | 宽    | 提供方只有能力卡 → `data-capability-package` 对应卡内出现条目                                    |
| 未识别的提供方 → 组尾卡    | S-PLUGIN-A2-02    | 亮/暗 | 宽    | 条目落在组尾卡；显示名称解析失败时文案中不含 `pluginId`（结构断言：渲染文本不含该 id 子串）      |
| 撞名两卡各写对方           | S-PLUGIN-A2-02    | 亮/暗 | 宽    | 两条记录分别落在两张卡，各自引用的对方名称不同                                                   |
| 读取失败 ≠ 全部生效        | S-PLUGIN-A2-05    | 亮/暗 | 宽/窄 | 假 bridge 让 `plugin.commands` 失败 → 出现 `role="alert"` 与重试按钮；点重试再调一次；成功后消失 |
| 目录变更 / 能力启停后重拉  | S-PLUGIN-A2-02    | 亮    | 宽    | 派发 `catalog` 信封或启停成功 → `plugin.commands` 再调一次、段落换新表                           |
| 窄窗口、长命令名、长理由   | S-PLUGIN-A2-02N   | 亮    | 390px | 单列、无横向滚动、理由全文可读                                                                   |
| 键盘与焦点                 | S-PLUGIN-A2-02/05 | 亮/暗 | 宽/窄 | Tab 经过「重试」→ 各卡原有按钮；段落不进入 Tab 顺序；焦点环不被裁切                              |

实现完成后在亮/暗主题、1440px 与 390px 窗口各做一次对照验收，截图标「实现验收」。

#### 已裁定（主会话，2026-10-07，对 v1 未决问题）

1. core 保留插件 id，宿主/App 按 catalog 解析显示名称后展示；解析不到写「未识别的插件」。
2. 「修正后重新安装」改写为只指向现存动作；核实结果：「内置插件」卡上的「停用」是页面上唯一现存的修复动作，
   声明类错误没有可执行动作（见未决 2）。
3. 只在「内置插件」组有卡的提供方，命令挂到那张能力卡（S-PLUGIN-A2-04）。
4. 两插件撞名，每张卡各写「与〈对方名称〉冲突」，可以接受。
5. 读取失败不得静默成空表，补错误态与重试（S-PLUGIN-A2-05）。
6. 组名以「内置插件」为准并修正规则；目录组组头改为「可配置的插件」。

#### 仍未决

1. **保留名的占用方名称从哪来。** core 的 `reservedNames` 只是名字列表，不带占用者；要写出「已由「〈占用方〉」
   保留」并指向停用它，宿主须在保留名上附带归属插件。做不到时只能写「已由另一项已启用的插件保留」，下一步
   指不到具体的卡。
2. **声明类错误没有修复动作。** 随应用发布的插件无法单独重装，页面上也没有更新入口（未核实应用内是否有
   「检查更新」）。当前文案只说明影响范围、不给下一步，严格说不满足三段式第三段；需裁定可接受，或指向更新入口。
3. **冲突双方都不可停用**（「固定启用」或「由部署策略管理」）时没有任何可指向的动作；理论上只会出现在发行
   catalog 自身有缺陷时，是否需要单独文案待定。
4. 现有能力卡在名称下方显示包级标识（`CapabilityPane` 的 `block.packageName` 一行），与本初稿「界面不出现
   内部标识」的要求冲突。本切片不改，是否记入 D1 待定。
5. 宿主与插件代码里另有五处用户可见文案写着「在「能力」一组中」（`topos-host` 的 `summon.ts`、
   `summon-external-runtime.ts`，`plugin-automation` 的 `AutomationPane.tsx`，`plugin-image-understanding`
   的 `describe.ts`，`plugin-image-generation` 的 `generate.ts`）。规则已改，代码文案需在实现切片里同步，
   不在本次只改图与 spec 的范围内。

### 23.7 会话检视分区槽 UX 初稿

前置片 G5（U12，见 `diagnostics/hardcut-g-shared-primitives.md`）把「任务监控」页签里的三个分区
（任务 / 产出 / 团队，今天由 `ConversationMonitor.tsx` 按 `MonitorModuleId` 写死）改为
`conversation-inspector` slot 的隔离 surface。**分区主体视觉不变**，由各 owner 在 C3c / C4 / C6-5
里做前后截图等价；本节只定义平台新增的可见态。屏幕 **S-APP-06**，**UX 初稿 v1，2026-10-07，
状态：初稿**（未经用户确认，不得写成「已确认」）。设计源 `assets/inspector-slots-v1.html`（直接
`<link>` 引 `packages/topos-app/src/shared/theme/tokens.css`，零颜色字面量），PNG 由
`assets/render-inspector-slots.mjs` 经 Playwright 无头 Chromium 真渲染；内容均为示例数据。
`design §12.2` 的 slot 清单裁决仍由 G5 实现提交补写，本节不代替它。

现状对照（2026-10-07，`gallery/app-preview.tsx` 整壳预览、真实 App 组件、不连宿主，同一脚本
`BASELINE=1` 截取）：

![S-APP-06 现状：带团队的会话（亮）](assets/ux-inspector-slots-v1-baseline-team-light.png)
![S-APP-06 现状：带团队的会话（暗）](assets/ux-inspector-slots-v1-baseline-team-dark.png)
![S-APP-06 现状：任务与产出（亮）](assets/ux-inspector-slots-v1-baseline-tasks-light.png)
![S-APP-06 现状：任务与产出（暗）](assets/ux-inspector-slots-v1-baseline-tasks-dark.png)
![S-APP-06 现状：390px 窄窗口](assets/ux-inspector-slots-v1-baseline-narrow-light.png)

设计（全板 + 三个新增态逐张 × 亮/暗 + 窄窗口）：

![S-APP-06a–e 会话检视分区槽（亮）](assets/ux-inspector-slots-v1-light.png)
![S-APP-06a–e 会话检视分区槽（暗）](assets/ux-inspector-slots-v1-dark.png)
![S-APP-06b 加载中（亮）](assets/ux-inspector-slots-v1-loading-light.png)
![S-APP-06b 加载中（暗）](assets/ux-inspector-slots-v1-loading-dark.png)
![S-APP-06c 加载失败 / 未响应（亮）](assets/ux-inspector-slots-v1-failed-light.png)
![S-APP-06c 加载失败 / 未响应（暗）](assets/ux-inspector-slots-v1-failed-dark.png)
![S-APP-06d 插件停用（亮）](assets/ux-inspector-slots-v1-disabled-light.png)
![S-APP-06d 插件停用（暗）](assets/ux-inspector-slots-v1-disabled-dark.png)
![S-APP-06 窄窗口 390px](assets/ux-inspector-slots-v1-narrow.png)

屏幕编号：`S-APP-06a` 正常态与结构归属；`S-APP-06b` 加载中；`S-APP-06c` 加载失败 / 未响应
（含整页签断连）；`S-APP-06d` 插件停用；`S-APP-06e` 三帧运动与减少动态效果；`S-APP-06` 窄窗口。

交互约定：

- **入口**：不新增入口与页签。分区只出现在「任务监控」页签内；侧边栏开合、`Escape` 关闭、关闭后
  焦点回 `[data-inspector-toggle]` 全部沿用现状。
- **结构归属**：分区标题行由 App 在 iframe 外绘制，文字取 manifest surface `title`；计数由 surface
  经受控通道上报，未上报前不显示数字（不显示 0）。主体是 `sandbox="allow-scripts"` iframe，高度经
  既有 resize 通道上报，iframe 内不出现滚动条，整列仍由页签面板统一纵向滚动。
- **排序**：manifest `order` 升序，同序按 surface 不透明键字典序；App 不读插件 id 语义。三个现有
  分区迁移后 order 取 100 / 200 / 300，保持「任务 → 产出 → 团队」。加载中与失败的分区占住原位。
- **空态**：`when-active` 分区在 surface 报告有内容前不占版面、报告无内容即移除（等价于现状
  「没有就不画」）；`always` 分区始终占位，其自身空态由插件画。全部分区均已答复且无一可见时沿用现状
  文案「当前会话尚无可监控内容。」；仍有分区未答复时**不得**提前显示这句话。
- **加载**：重新加载或新 generation 时保留标题、去掉计数，主体换为三条静态占位条，高度取该分区
  上次高度（首次 96px）；无旋转图标、无扫光；读屏经 `role=status` 读到「正在载入「<标题>」分区」。
  首次打开且尚无分区答复时整页签只显示一组占位。超过 10 秒未就绪即转失败态。
- **错误**：加载失败、超时与运行中未响应只替换出错的那一个分区，三段式：「「<标题>」分区未能加载 /
  已停止响应」+ 原因（打开时出错 / 运行中出错 / 未在 10 秒内完成加载）且说明其余分区不受影响 +
  下一步。动作只有两个且都真实存在：「重新加载」（取新 surface session 与 MessagePort，不复用旧句柄）
  与「前往「插件」页」（打开「插件」页的「插件」页签）。失败态不受 `visibleWhen` 约束——失败必须看得见。
- **断连**：sidecar 断连是整页签的事，只在页签顶部显示一次现有文案「后台服务连接中断。重新连接后将
  恢复此界面。」，各分区冻结为不可操作（保留计数），不逐分区重复；重连后全部换新 session 与端口。
- **停用**：插件停用即撤销其 runtime surface，分区移除、其余分区合拢；页签底部一行低对比脚注
  「「<标题>」所属插件已停用，此分区暂不显示。」+「管理插件」（打开「插件」页的「插件」页签）。脚注只在
  确有声明了本 slot 的插件处于停用时出现；此处不提供「重新启用」，不执行插件代码。
- **键盘焦点**：Tab 顺序为页签栏 → 关闭 → 各分区按 order（分区 iframe 或失败卡动作）。分区是
  `role=region` 并以标题 `aria-labelledby`；「重新加载」后焦点移到该分区标题（`tabindex=-1`），就绪后
  不抢焦点。iframe 获焦时 `Escape` 归插件，不被 App 劫持；焦点环落在 iframe 容器外沿，不被裁切。
- **窄窗口（≤760px）**：检视列占满宽度，分区纵向堆叠不变；失败卡动作折行到文字下方。现状 390px
  截图显示检视列以透明背景叠在对话之上（`.previewColumn` `background: transparent` 与
  `position: absolute` 叠加的既有缺陷），本稿按不透明容器绘制，修复归属见未决问题。
- **长文本**：分区标题单行省略、可访问名称保留全文；失败说明与脚注完整换行、不截断；主体内的
  长文本由插件处理。
- **运动**：载入 → 就绪：高度沿下沿生长 200ms `cubic-bezier(.2,0,0,1)`，内容延迟 40ms 淡入
  120ms；移除：收起 160ms `cubic-bezier(.4,0,1,1)`；失败卡原位替换不做动画；标题行全程钉住。
  减少动态效果下全部即时切换，状态改由占位条形状与文字表达。

验收映射：

| 场景                   | 屏幕                 | 亮/暗 | 宽/窄    | 键盘与长文本                                           |
| ---------------------- | -------------------- | ----- | -------- | ------------------------------------------------------ |
| 正常态排序与主体等价   | S-APP-06a + baseline | 亮/暗 | 1440/390 | 与现状截图逐项对照；标题省略保留可访问名称             |
| 分区加载与首次打开     | S-APP-06b            | 亮/暗 | 宽/窄    | 无旋转器；`role=status` 可读；未答复前不出现全局空态   |
| 加载失败、超时与未响应 | S-APP-06c            | 亮/暗 | 宽/窄    | 两个动作可聚焦；重新加载后焦点到分区标题；其余分区可用 |
| sidecar 断连           | S-APP-06c 下卡       | 亮/暗 | 宽       | 只一处提示；分区不可操作；重连换新端口                 |
| 插件停用与全部停用     | S-APP-06d            | 亮/暗 | 宽/窄    | 脚注动作可聚焦且指向真实页签；不执行插件代码           |
| 三帧与减少动态效果     | S-APP-06e            | 亮    | 宽       | 标题行不动；减少动态效果即时切换                       |
| 窄窗口                 | S-APP-06 窄窗口      | 亮    | 390      | 无横向滚动；失败卡动作折行                             |

未决问题（实现前需裁决）：

1. 计数由谁出：本稿让 surface 上报、App 绘制；若 bridge 不愿新增「摘要上报」，计数只能挪进 iframe，
   标题行与主体之间的基线对齐要另验。
2. `when-active` 的判据：本稿假定 surface 上报有无内容；若改由 host topic 判定，首次打开的占位时长不同。
3. 任务分区与团队分区的互斥（现状 App 在有团队时把任务行交给团队分区，`ConversationMonitor.tsx`
   `team === undefined ? rows : []`）迁移后归谁裁决——平台不应认识两个插件之间的关系，需在 C4/C6 定。
4. 停用脚注是否常驻：本稿在有停用插件时常驻；若用户主动停用后觉得是噪音，可改为仅在本次打开期间
   刚发生停用时显示。
5. 390px 透明叠层是既有缺陷，是否由 G5 顺带修复（会让「主体等价」的窄窗基线改变）还是另立任务。
6. 10 秒超时取值暂定，未与 `PluginSurfaceHost` 其它槽统一。

主会话裁定（2026-10-08，G5 实现据此落地）：

1. 计数由 surface 经桥（`surface.report`）上报，App 绘制标题行与计数；iframe 不画自己框外的东西。
2. `when-active` 判据同样由 surface 上报（`active`），不由 host topic 判定。
3. 任务分区与团队分区的互斥不在平台裁决，留给 C6；平台只提供「分区自报 inactive」。
4. 停用脚注只在本次打开期间刚停用时显示（检视列卸载即清空），不常驻；缺省态不摆标记。
5. 390px 窄窗口检视列透明缺陷由独立分支 `fix/inspector-narrow-overlay` 修复，G5 不处理。
6. 加载超时与其它 surface 槽统一、复用既有常量、不新造 10 秒。**实现核查：既有 surface 槽
   （route / settings / transcript-card / composer-addon / conversation-overlay / input-request）
   均无任何加载超时常量**，因此 G5 不设加载超时，失败态原因只有「打开时出错」；上文「未在 10 秒内
   完成加载」与「运行中出错 / 已停止响应」两条原因随之未实现（运行中出错另需 `diagnostics.reportSurfaceError`
   能力，见 §12.7，尚无实现）。若要超时，应作为全部 surface 槽共用的一个平台常量另行裁决。
   **后续（D1，§23.26）**：已立统一常量 `SURFACE_LOAD_TIMEOUT_MS = 10_000`，「未在 10 秒内完成加载」这条原因随之实现。
7. §12.2 slot 清单已由 G5 实现提交补写本槽裁决。

实现差异（如实记录）：

- 初稿「iframe 高度复用既有 resize 通道」——仓内并无该通道；高度改由 `surface.report.height` 上报
  （上限 20000px，后由 `topos-team-card-inline-flow` D5 放到 200000px）。
- 移除时的 160ms 收起动画未实现：插件停用即卸载分区、`when-active` 自报无内容即不占版面，二者都即时
  切换；载入 → 就绪的高度生长（200ms）与内容淡入（延迟 40ms、120ms）已实现，减少动态效果下即时。
- 首版只接通 App 内的分区；`plugin.list` 在启停与目录失效后重读（此前只在首轮读一次，停用插件的
  runtime 界面会一直挂着）。

实现截图（2026-10-08，整壳预览 `?inspector=<档>` 注入合成分区，App 零改动；
`assets/render-inspector-slots-impl.mjs` 渲染）。未加 `?inspector` 时检视列与现状基线
`ux-inspector-slots-v1-baseline-tasks-light.png` / `-team-dark.png` **逐像素一致**（差异像素 0），
即现有三个分区的行为与外观未变：

![S-APP-06a 实现：正常态（亮）](assets/ux-inspector-slots-v1-impl-ready-light.png)
![S-APP-06a 实现：正常态（暗）](assets/ux-inspector-slots-v1-impl-ready-dark.png)
![S-APP-06a 实现：与团队分区交错排序](assets/ux-inspector-slots-v1-impl-team-light.png)
![S-APP-06b 实现：加载中（亮）](assets/ux-inspector-slots-v1-impl-loading-light.png)
![S-APP-06b 实现：加载中（暗）](assets/ux-inspector-slots-v1-impl-loading-dark.png)
![S-APP-06c 实现：加载失败（亮）](assets/ux-inspector-slots-v1-impl-failed-light.png)
![S-APP-06c 实现：加载失败（暗）](assets/ux-inspector-slots-v1-impl-failed-dark.png)
![S-APP-06d 实现：插件停用（亮）](assets/ux-inspector-slots-v1-impl-disabled-light.png)
![S-APP-06d 实现：插件停用（暗）](assets/ux-inspector-slots-v1-impl-disabled-dark.png)
![S-APP-06 实现：390px 窄窗口（透明叠层为既有缺陷，见裁定 5）](assets/ux-inspector-slots-v1-impl-narrow-light.png)

逐帧对照：06a 标题行、计数位置与分隔线同现状；06b 三条静态占位条、无旋转器；06c 三段式失败卡与
两个动作同初稿；06d 分区移除、底部一行脚注与「管理插件」同初稿。断连态（06c 下卡）与整页签首次占位
无预览档，由 `test/app/composition/inspector-sections.test.tsx` 覆盖。

### 23.8 共享展示原语 G2（U4–U6；U7 未开放，2026-10-08）

合并设计见 `diagnostics/hardcut-g-shared-primitives.md`（下称 G 文档）§1.3 与冲突裁定 K2–K4；本节只记
落地时的裁决与偏差。

**U4 工具调用摘要规格（K2）**。manifest 工具 descriptor v1 增可选
`presentation.summary: { from: 'input', fields: [1–4 个顶层键] }`；contract 严格解析（未知键、空、超过四个、
重复、带层级的键整份清单拒收），core `ToolUiPresentation.summary` 防御性读取（非法规格整条丢弃，身份其余照常）。
规格随 descriptor 进入 `descriptorDigest` 与持久回执；plugin-runtime `descriptorMatches` 把规格逐字段纳入比对，
运行时自报与 manifest 不一致即 `PLUGIN_TOOL_DESCRIPTOR_MISMATCH`。**否决**插件回调与「回执存结果串」：
实时回执在一次调用的第一帧（流式时是 `tool.pending`，入参未到）之后立即发出。

- 计算：core/protocol `toolSubjectOf(spec, input, limit = 80)`——取首个非空字符串字段，去首尾空白、取首行、
  超限截断并以 `…` 收尾；一个都取不到即无摘要。App 转录与 CLI（富渲染与纯文本两条）共用这一个函数，
  CLI 渲染层不得引 core，规格由翻译层绑成纯函数随视图事件交下去。
- 帧序：回执先到时，入参一到即按规格计算；入参先到时，行上留存入参顶层短字符串的有界副本（每字段
  ≤200 字，先去前导空白），回执晚到时重算。**规格是 owner 的权威**：有规格就不再落到 App 内置摘要表或
  CLI 通用短字段，算不出即无摘要。
- 回放：持久回执原样携带规格，回放从「封存规格 + 已记录入参」重算，owner 停用后结果不变；不查询在线
  投影器。「模型可见即已记录」不受影响——摘要只用于界面，且只由已记录事件计算。
- 偏差：Workflow 声明 `fields: ['name']`，未照搬 App 旧表的 `name ?? id`——`id` 不在其入参 schema 里，
  owner 用例断言规格字段 ⊂ 入参顶层键。合法入参下界面摘要与现状逐字相同。

**C7 Workflow 并入 G2 作首个 Wire**：App 摘要表 `workflow_load/start` 两行删除，CLI 零消费者的
`TOPOS_WORKFLOW` 映射删除（门闩由 manifest `environmentKey` 通用读取）；平台各包内的 Workflow 自检与样本名
移入 Acceptance 或换中性名，台账行关闭。共享 UI 图标闭集的 `workflow` 是图标库自身的图标名（通用视觉词汇，
C7 诊断已裁定保留），`platform-plugin-ownership` 门禁只在两份闭集文件里对「与图标名同形的 owner 标识」豁免。

**前后截图等价（U4 / C7）**：同一份帧链（装载走流式入参、回执先于入参；启动一次给全、入参先于回执；
两者都带 owner 回执）分别在切片前的 App 转录代码（靠内置表出摘要）与切片后（只认回执规格）下渲染，
`test/tool-summary.fixture.tsx` + `tool-summary.browser.test.ts`。平台包里不写插件工具名，对照时由命令行传入：
`TOPOS_TOOL_SUMMARY_QUERY='names=workflow_load,workflow_start&icon=workflow' TOPOS_TOOL_SUMMARY_SHOTS=<目录>
pnpm --filter @topos/app exec vitest run --config vitest.browser.config.ts test/integration/tool-summary.browser.test.ts`；
切片前一侧把 `tool-input.ts` / `tool-presentation-consumer.ts` / `transcript-types.ts` 换回基线 `236c111f5` 后同命令出图。
亮/暗两帧 PNG 逐字节相同，无需 UX 初稿。

![U4 切片前（亮）](assets/ux-g2-tool-summary-before-light.png)
![U4 切片后（亮）](assets/ux-g2-tool-summary-after-light.png)
![U4 切片前（暗）](assets/ux-g2-tool-summary-before-dark.png)
![U4 切片后（暗）](assets/ux-g2-tool-summary-after-dark.png)

**U6 带键描述符与命名空间帧渲染规则（K4）**。`ExtensionDisplay` 增 `key?`、`absorbsToolCallId?`（封存校验：缺席或
非空字符串）。规则只对 `plugin.<pluginKey>.<local>` 帧生效，owner 由平台用 contract `parsePluginEventType` 从类型解析：

1. App：不带描述 → 只记序号不出行；带 `key` → 同 (owner, key) 后到者整张替换、位置取首帧，跨运行生效；
   带 `absorbsToolCallId` → 只隐藏同一轮里**回执 owner 与本帧 owner 相同**的工具卡，在上屏时（`surfaceRows`）计算，
   与帧序无关。为此实时回执增带 `owner`（与持久回执同一字段），App 行上记为 `toolOwner`。
2. CLI：任何带描述的扩展帧（不限命名空间）打 `标题 · 摘要 · 状态`，`tone:'warn'` 升 warn 级，**不印内部类型码**；
   命名空间帧不带描述时有 `message` 按 `level` 打一行、否则静默；其余未知事件维持现状。终端只追加，键控替换与
   吸收不适用，每帧照实一行（偏差，已知）。
3. 生产 Wire：现网 Memory 每轮开场的带描述扩展帧在 CLI 由「收到本端不认识的事件」变为 owner 写给人看的一行；
   App 键控与吸收由 acceptance 两个合成插件穿真实 Host 验证（首个生产键控生产者是 C4）。

**未做、需另立 UX 初稿（停在这里报告）**：G 文档 U6 的 `DisplayItem.mark` 与 U7 `ExtensionActivity`。二者都是
现有卡片上**没有的可见态**——`mark` 要在通用条目行里画出 `TaskMark` 的五态（条目行与任务行版式不同，左侧色带、
内边距都不一致）；`activity` 要让活动坞的身份色与状态徽章改由 owner 给的 tone 决定，并新增逐项进度。没有生产者、
也没有可对照的现状，按 `control/rules/ux-design-workflow.md` 须先出初稿，故本片协议里不开放这两格（封存校验拒收）。

**U5 回放条目 `presented`（K3）**。`ReplayEntry` 新增 `{kind:'presented', eventType, extType?, owner, display}`，`display`
与转录同一闭集（core `extensionDisplayOf`，即封存描述符的同一份严格判据）。校验上限：标签 ≤16、摘要 ≤96、标题 ≤120 字；
越界降为 `other`。来源优先级：活动 owner 的 `replayEntry` 投影 → 命名空间事件写入期封存的
`uiPresentation.kind:'descriptor'` → `other`。第二级只读事件自身，不查询在线投影器，也不按类型猜；`owner` 是
pluginKey——第一级由 plugin-runtime 按投影注册者填写（插件自报一律覆盖），第二级取类型里的 key 段。
observability 因此多两条指向 `protocol/` 的值引用（白名单与理由在 `no-runtime-dependency.test.ts`）。
App 诊断页：标签取 `display.tag`（缺席时「能力记录」），说明一行取「标题 · 摘要 · 状态」，展开区只取文本块；
trajectory 插件同样只读通用字段。Wire：acceptance 合成插件穿真实 Host `session.replay`（owner 在 / 撤销两态）。

**未做：Memory 改产 `presented`（C2-2）**。现状同一条记忆快照在两页上的措辞并不出自同一组字段——诊断页标签「记忆」、
说明「本轮参考了 N 条记忆」，轨迹页标题「记忆上下文」、摘要是记忆正文。通用 `presented` 只有一份描述：诊断页标签与
轨迹页标题都取 `tag`，两页必有一页改字（「记忆」或「记忆上下文」）。属于可见文案变化，须先由 UX 定一个说法，
故 Memory 的投影与 App/轨迹里 `topos.memory.context` 的特判都原样保留，归 C2。

### 23.9 活动摘要与卡片标记 UX 初稿（U6 `mark` / U7 `activity`）

> 编号说明：任务书原定本节为 §23.8，但 §23.8 已由 G2 落地记录占用（「共享展示原语 G2」），为不改动既有小节，
> 本节顺延为 §23.9。

G2（§23.8）把 U6 `DisplayItem.mark` 与 U7 `ExtensionActivity` 留在协议之外：二者都是现有卡片上**没有的可见态**，
须先出初稿。首批消费者是 C4 Work（清单卡条目标记、活动行）、C5 Subagent（活动行）、C6 Team（成员活动行）。
目标是迁移后三类现有卡片与活动行**视觉等价**，**三处按用户裁决修正的现状画法除外**（见 S-APP-07d）；本节另定义
通用化后新增的状态。屏幕 **S-APP-07**（条目标记）与 **S-APP-08**（活动摘要），**UX 初稿 v2，2026-10-08，状态：初稿**
（替代同日 v1；v2 并入用户裁决与主会话 API 裁定，仍未经用户确认整稿，不得写成「已确认」）。设计源
`assets/activity-mark-v2.html`（直接 `<link>` 引 `packages/topos-app/src/shared/theme/tokens.css`，零颜色字面量；图标为
`@phosphor-icons/react` regular 字重原始路径），PNG 由 `assets/render-activity-mark.mjs` 经 Playwright 无头 Chromium
真渲染（缺省渲 v2，`VERSION=v1` 重渲存档）；内容均为示例数据。v1 设计源 `assets/activity-mark-v1.html` 与
`assets/ux-activity-mark-v1-*.png`（基线除外）保留为被替代版本，不再作验收依据。

现状基线（2026-10-08，基于 `ff816ed8b`；`packages/topos-app/gallery/activity-mark-baseline.html` 离线夹具渲染真实
`TranscriptPane` / `PresentationCard` / `ActiveDock`，不连宿主、不改组件；同一脚本 `BASELINE=1` 截取）：

![S-APP-07 现状：清单卡、子代理卡与通用条目（亮）](assets/ux-activity-mark-v1-baseline-cards-light.png)
![S-APP-07 现状：清单卡、子代理卡与通用条目（暗）](assets/ux-activity-mark-v1-baseline-cards-dark.png)
![S-APP-08 现状：活动面板（亮）](assets/ux-activity-mark-v1-baseline-dock-light.png)
![S-APP-08 现状：活动面板（暗）](assets/ux-activity-mark-v1-baseline-dock-dark.png)

设计 v2（全板 × 亮/暗，逐屏 × 亮/暗，窄窗口 × 亮/暗）：

![S-APP-07/08 全板（亮）](assets/ux-activity-mark-v2-light.png)
![S-APP-07/08 全板（暗）](assets/ux-activity-mark-v2-dark.png)
![S-APP-07a/b 闭集与迁移后清单卡（亮）](assets/ux-activity-mark-v2-mark-light.png)
![S-APP-07a/b 闭集与迁移后清单卡（暗）](assets/ux-activity-mark-v2-mark-dark.png)
![S-APP-07c 标记降级、长文本、减少动态效果（亮）](assets/ux-activity-mark-v2-mark-degrade-light.png)
![S-APP-07c 标记降级、长文本、减少动态效果（暗）](assets/ux-activity-mark-v2-mark-degrade-dark.png)
![S-APP-07d 借迁移修正的三处现状画法（亮）](assets/ux-activity-mark-v2-fixes-light.png)
![S-APP-07d 借迁移修正的三处现状画法（暗）](assets/ux-activity-mark-v2-fixes-dark.png)
![S-APP-08a 迁移后活动面板与字段来源（亮）](assets/ux-activity-mark-v2-activity-light.png)
![S-APP-08a 迁移后活动面板与字段来源（暗）](assets/ux-activity-mark-v2-activity-dark.png)
![S-APP-08b 活动降级（亮）](assets/ux-activity-mark-v2-activity-degrade-light.png)
![S-APP-08b 活动降级（暗）](assets/ux-activity-mark-v2-activity-degrade-dark.png)
![S-APP-08c 多插件并存、上限与长文本（亮）](assets/ux-activity-mark-v2-activity-stack-light.png)
![S-APP-08c 多插件并存、上限与长文本（暗）](assets/ux-activity-mark-v2-activity-stack-dark.png)
![S-APP-08d 运动三帧（亮）](assets/ux-activity-mark-v2-motion-light.png)
![S-APP-08d 运动三帧（暗）](assets/ux-activity-mark-v2-motion-dark.png)
![S-APP-07/08 窄窗口 390px（亮）](assets/ux-activity-mark-v2-narrow-light.png)
![S-APP-07/08 窄窗口 390px（暗）](assets/ux-activity-mark-v2-narrow-dark.png)

屏幕编号：`S-APP-07a` 标记闭集；`S-APP-07b` 迁移后清单卡；`S-APP-07c` 标记降级、插件停用、长文本与减少动态效果；
`S-APP-07d` 借迁移修正的三处现状画法（v2 新增）；`S-APP-08a` 迁移后活动面板、逐项进度与字段来源；`S-APP-08b` 活动
降级；`S-APP-08c` 多插件并存、上限与长文本；`S-APP-08d` 三帧运动与减少动态效果；`S-APP-07/08` 窄窗口。

**裁决记录（2026-10-08）**

- 用户裁决：①`pending` 改为静态图形、`stopped` 改为独立图形、活动标题过长加省略号，三处借迁移一并修正（对应 v1
  未决 3、8）；②Memory 回放条目统一为「参考记忆」，诊断页与轨迹页都改（对应 v1 未决 9），交 C2-2 落地——诊断页标签
  「记忆」→「参考记忆」、轨迹页标题「记忆上下文」→「参考记忆」，说明行「本轮参考了 N 条记忆」不变。
- 主会话 API 裁定：`mark` 闭集采用下表六值；U7 删 `tone`，徽章色调由同一闭集的 `status` 决定，新增 `detail`；条目
  `tag` 改为 `tags`（≤ 2，执行者、受阻原因）；条目新增可选 `focused: boolean`，每个插件同一时刻至多一项；描述符新增
  `avatar: { seed }`，平台用现有算法从 seed 算头像与色调、不认 Agent 名；跨插件去重用 `correlation.key`，同 key 只留
  依赖方插件那一行，方向取平台已知的插件依赖图；面板总进度由平台按活动条目 `status` 汇总，不归任何插件；窄窗口
  带标签条目折第二行，接受（对应 v1 未决 1、2、4、5、6、7）。

**对 G 文档（`diagnostics/hardcut-g-shared-primitives.md`）U6 / U7 草案的修订**（以本节为准，G 文档原文不改）：

```ts
type DisplayMark = 'done' | 'running' | 'pending' | 'blocked' | 'failed' | 'stopped'; // 草案五值，补 stopped
interface DisplayItem {
  readonly label: string;
  readonly tone?: string;                 // 有 mark 时只作用于标签，不作用于标记、不画色带
  readonly state?: string;
  readonly tags?: readonly (string | { readonly label: string; readonly tone?: string })[]; // 取代 tag，≤ 2
  readonly mark?: DisplayMark;
  readonly focused?: boolean;             // 每个插件同一时刻至多一项
}
interface ExtensionDisplay { …; readonly avatar?: { readonly seed: string };
  readonly correlation?: { readonly key: string }; readonly activity?: ExtensionActivity }
interface ExtensionActivity {
  readonly kindLabel: string;             // ≤ 8 字
  readonly status?: DisplayMark;          // 决定徽章色调与是否留在面板；草案的 tone 删去
  readonly statusLabel?: string;          // ≤ 6 字；缺席取闭集缺省词
  readonly progress?: { readonly done: number; readonly total: number }; // 非负整数、done ≤ total、total ≥ 1
  readonly detail?: string;               // ≤ 80 字，最多两行
}
```

`correlation` 放在描述符上而不是 `activity` 里，与 K7 的 `correlation: {key}` 同形；平台不解释 key 的含义。

**闭集 `DisplayMark`（已采纳）**。插件**不能**指定标记或状态徽章的颜色：

| 取值      | 图形                     | 色调              | 缺省读屏名 / 缺省词 | 标题 | 相对现状                         |
| --------- | ------------------------ | ----------------- | ------------------- | ---- | -------------------------------- |
| `done`    | `Check`                  | green             | 已完成              | 淡化 | 不变                             |
| `running` | `CircleNotch`，1.2s 旋转 | blue              | 运行中              | 常规 | 不变                             |
| `pending` | `CircleDashed`，静止     | slate             | 待办                | 常规 | **修正**：原为旋转 `CircleNotch` |
| `blocked` | `Warning`                | amber，状态字同色 | 受阻                | 常规 | 不变                             |
| `failed`  | `WarningCircle`          | rose，状态字同色  | 失败                | 淡化 | 不变                             |
| `stopped` | `Prohibit`               | 前景 45%          | 已停止              | 淡化 | **修正**：原为灰色 `Check`       |

六档图形两两不同，减少动态效果下（缺口圆静止）也不靠颜色区分。

交互约定：

- **入口**：不新增入口。标记只出现在描述符 `items` 块的条目上；活动行只出现在既有活动面板（`ActiveDock`，标题
  「当前活动」）里。点击活动行、收起/展开、窄窗口徽章全部沿用现状。
- **标记的唯一判据**：图形、色调、状态字颜色、标题是否淡化、读屏名都由 `mark` 一个值查表得出（§2.1）。条目自带的
  `tone` 在有 `mark` 时只作用于条目标签，不作用于标记，且**不画左侧色带**。状态字仍由插件写在 `state` 里、原样显示。
- **标签与焦点**：`tags` 至多两枚，按数组顺序排在标题后（执行者在前、受阻原因在后），各自取自身 `tone`（闭集，认不出
  落中性档）。`focused: true` 的条目加粗并带左侧 2px 色带，色带色调取该条 `mark` 的色调（无 `mark` 时取中性档）；同一
  插件同一时刻至多一项，多报时以该插件最新一帧里文档序第一条为准，其余忽略；旧卡上的焦点在新帧到达时消失。
- **缺省态不摆标记**：不带 `mark` 的条目不画标记；同一 `items` 块里只要有一条带标记，整块预留 13px 标记位使标题
  左缘对齐；整块都没有标记时版式与现状通用条目完全相同。
- **未知取值**：解码器把闭集外的 `mark` 当作缺席——标记位留空，状态字照常显示；不画问号、不落到任何缺省图形。
  活动的 `status` 同理：认不出但有 `statusLabel` → 中性档徽章原样显示文字；都没有 → 不画徽章。
- **插件停用**：转录卡是已记录的历史，不因停用而消失；卡上 `running` 标记停止旋转（图形不变）。仅当所属插件处于
  停用、且卡上仍有未终结标记（`running` / `pending` / `blocked`）时，卡片底部一行低对比脚注「所属插件已停用，以上为
  停用前的最后状态。」，不提供按钮、不执行插件代码。活动面板里停用插件的行即时移除、其余合拢，面板底部一行
  「「<插件名>」已停用，其活动不再显示。」+「管理插件」（打开「插件」页的「插件」页签）；脚注只在本次面板打开期间刚
  发生停用时显示，面板卸载即清空（与 §23.7 裁定 4 同一规则）；面板因此再无行时整块不显示。
- **身份章**：描述符带 `avatar.seed` 时，平台用现有身份算法（`processIdentityOf` 所用的同一套哈希与头像查找）从 seed
  算出头像与色调；seed 是不透明串，平台不认 Agent 名。无 `avatar` 时取描述符 `icon` / `tone`（既有闭集）。现状子代理
  按专家名、成员按成员名取色，迁移后由 owner 把同一个名字作 seed 交来即与现状等价。
- **活动行字段**：`kindLabel`（类别词，现状「工作项 / 子代理 / 团队成员」由各 owner 写）、`status`（徽章色调）、
  `statusLabel`、`progress`（「完成数/总数」文字，放在类别词后以「·」隔开，读屏名「进度 n / m」；不画逐行进度条；
  不合法整格不出，不夹取、不显示 0/0）、`detail`（说明行，承载现状依赖那一格的文字；单前置 / 多前置折线形状归 C6）。
- **行何时离开面板**：该键最新描述符不再带 `activity`；或 `status ∈ {done, failed, stopped}`（与现状「终态即离开」
  一致）；或所属插件停用；或切换会话。
- **排序**：一张平铺列表，按每个 (owner, key) 首帧先后排列，后续帧原位替换（与 U6 键控「位置取首帧」同一规则）；
  跨插件交错，不按插件分组、不置顶受阻行。
- **跨插件去重**：多个插件的活动带相同 `correlation.key` 时，只保留**依赖方**插件那一行（依赖方向取平台已知的插件
  依赖图：A 依赖 B 则留 A；子代理依赖工作项，于是派给子代理的工作项只留子代理那一行，与现状「留带身份的那条」等价），
  位置取被合并各行中最早的首帧。两插件间无依赖关系时两行都保留（安全约束，见下文第二轮裁决 1）。
- **总进度**：面板顶部进度条由平台按本会话全部活动条目的 `status` 汇总——分子是 `status = done` 的条目数，分母是
  条目总数（去重后计；已因终态离开面板的条目仍计入；停用插件的条目移出）；无任何条目带 `status` 时不显示进度条。
  不归任何插件，读屏名与悬浮提示为「活动进度 n / m」（不带领域词）。
- **上限**：每个插件最多 12 行（按首帧先后取前 12），超出的不画，在该插件最后一行之后放一行纯文字
  「「<插件名>」另有 N 项活动未显示，可在对话记录中查看。」（不可点：对话记录就在左侧）。面板总行数不设上限，列表在
  面板内纵向滚动（沿用现状）。收起徽章的数字计入未显示的项。
- **导航**：点击活动行滚到对应卡片；锚点由平台按 (owner, key) 生成，插件不写 DOM 锚点；找不到时沿用现状提示
  「该条目不在当前对话记录中，可能来自其他会话或已超出显示范围」。
- **键盘焦点**：条目本身不可聚焦（与现状一致），焦点停在卡头展开按钮；读屏顺序为标记读屏名（仅当无 `state` 时
  出声）→ 标题 → 标签 → 状态字。活动面板 Tab 顺序：收起按钮 → 各行按列表顺序 → 停用脚注的「管理插件」；说明行与
  超出说明不进 Tab 序列。活动行按钮读屏名 =「标题，类别，进度 n / m，状态」。
- **窄窗口（≤1200px 收起为徽章，沿用现状；卡片宽 <420px）**：活动面板展开后占满宽度，脚注与超出说明照常；清单卡里
  **带标签的条目**把标签与状态字整组折到第二行、与标题左缘对齐，只有状态字的条目仍单行。这是相对现状的可见变化，
  已裁定接受。
- **长文本**：条目标题至多两行后省略、标签与状态字不收缩；**活动标题单行、过长以省略号收尾**（修正现状无省略号的
  硬裁，行高不变）；`kindLabel` 超 8 字、`statusLabel` 超 6 字由解码器截断并以「…」收尾，`detail` 最多两行；所有截断处
  悬浮提示与读屏名给全文。
- **运动**：活动行进入——在列表中就位、高度自上沿向下展开 200ms `cubic-bezier(.2,0,0,1)`，内容延迟 40ms 淡入 120ms；
  离开——内容先淡出 80ms、高度收起 160ms `cubic-bezier(.4,0,1,1)`，下方行上移；徽章换档只换文字与色调不位移；
  条目标记换档即时替换图形。上方行与卡头全程钉住。**减少动态效果**下全部即时切换，缺口圆停止旋转；状态由图形、
  徽章文字与说明行表达，不写 0ms 过渡冒充动画。（现状活动行进出为即时切换，这是新增运动。）

验收映射（**「等价」指与现状基线截图逐项一致；S-APP-07d 的三处——`pending` 图形、`stopped` 图形、活动标题省略号——
不再以前后截图逐像素一致为证，改以 07d 设计图对照验收；其余部分仍要求等价**）：

| 场景                                 | 屏幕                    | 亮/暗 | 宽/窄 | 证据与键盘、长文本                                                    |
| ------------------------------------ | ----------------------- | ----- | ----- | --------------------------------------------------------------------- |
| 清单卡改由通用条目渲染               | S-APP-07b + baseline    | 亮/暗 | 1440  | 除「待办」「已取消」两行标记外逐项等价；两枚标签与焦点色带等价        |
| 三处现状画法修正                     | S-APP-07d               | 亮/暗 | 1440  | **不以逐像素等价为证**，对照 07d；减少动态效果下六档图形两两可分      |
| 未知 `mark`、混合块、无标记块        | S-APP-07c 左            | 亮/暗 | 宽    | 标记位留空且对齐；无标记块与现状通用条目逐像素一致                    |
| 插件停用后的转录卡                   | S-APP-07c 中            | 亮/暗 | 宽    | `running` 停转；脚注只在有未终结标记时出现；无按钮                    |
| 条目长标题与减少动态效果             | S-APP-07c 右            | 亮/暗 | 宽    | 两行省略、全文在悬浮与读屏名；缺口圆静止                              |
| 活动面板迁移后                       | S-APP-08a 左 + baseline | 亮/暗 | 1440  | 除标题省略号外逐项等价；身份章由 `avatar.seed` 算出与现状同色同头像   |
| 逐项进度与总进度                     | S-APP-08a、08c          | 亮/暗 | 宽/窄 | 读屏名「进度 n / m」；非法进度整格不出；总进度按 `status` 汇总        |
| 插件停用、未知状态、找不到对应记录   | S-APP-08b               | 亮/暗 | 宽/窄 | 「管理插件」可聚焦且指向真实页签；无状态时不画徽章                    |
| 多插件交错、跨插件去重、超限、长文本 | S-APP-08c               | 亮/暗 | 宽    | 首帧顺序稳定；同 `correlation.key` 只留依赖方；超出说明含插件名与数量 |
| 三帧与减少动态效果                   | S-APP-08d               | 亮/暗 | 宽    | 上方行不动；减少动态效果即时切换                                      |
| 窄窗口                               | S-APP-07/08 窄窗口      | 亮/暗 | 390   | 无横向滚动；带标签条目折第二行                                        |
| Memory 回放条目（C2-2）              | —（文案）               | —     | —     | 诊断页标签与轨迹页标题同为「参考记忆」，取同一个 `tag`                |

第二轮裁决（主会话，2026-10-08，按此定稿）：

1. **安全约束：无依赖关系的跨插件同 key 两行都保留**。两个互不依赖的插件报了相同 `correlation.key` 时，平台 SHALL 两行
   都保留，不按先到者或任何其它判据合并——否则一个插件可以借撞 key 藏掉另一个插件的行（与 U6 吸收只认同 owner 是同一
   类闸）。合并只发生在依赖图上有向可达的两插件之间，且留下的永远是依赖方。
2. **总进度读屏名改为「活动进度 n / m」**（可见 `title` 同）。进度由平台汇总，名称 SHALL NOT 带任何领域词；现状
   「工作项进度」随迁移改字，属本节已知的可见文案变化。
3. **`focused` 以同插件最新一帧为准**：同一插件同一时刻至多一项，取该插件最新一帧里文档序第一条；旧卡上的焦点在新帧
   到达时消失。按此定稿；C4 实现时若不可行再回改本节。

本节当前无仍未决问题。

**实现记录（硬切 C4 Work，2026-10-08）**。U6 `mark` 与 U7 `activity` 以工作项为首个生产者落地，API 以本节
上方的修订为准，另补三格（下列「实现补充」），均领域中性。

- **协议（core `protocol/presentation.ts`）**：`DISPLAY_MARKS = done | running | pending | blocked | failed | stopped`；
  `DisplayItem { label; tone?; state?; tags?(≤2，string | {label, tone?}); mark?; focused?; key? }`（单枚 `tag` 删去）；
  `ExtensionDisplay` 增 `avatar?: {seed}`、`correlation?: {key}`、`activity?: ExtensionActivity`、`placement?: 'activity'`；
  `ExtensionActivity { kindLabel; status?: DisplayMark; statusLabel?; progress?: {done, total}; detail? }`（无 `tone`）。
  封存校验（`projection-materialization.ts`）严格：闭集外的 `mark` / `status`、三枚标签、非布尔焦点、带 `tone` 的活动、
  非法进度、空种子 / 空关联键、闭集外的放置一律整份拒收；App 解码器防御性读取（闭集外当缺席、截断加「…」、非法进度整格不出）。
- **实现补充（不改变上方任何可见约定）**：①条目 `key`——活动面板导航锚点由平台按 (owner, key) 生成，同 owner 的活动行键与
  条目键相同时点那一行滚到清单卡里那一条；卡片外层留 `data-dock-card-targets`（JSON）供折叠时卡级降级。②`placement: 'activity'`
  ——这张键控描述符只喂活动面板、不在转录里画卡（清单卡里每一项各自的活动行就是这样）；同键改发一张不带 `activity` 的
  `placement: 'activity'` 描述符即从转录撤下那张卡、也从面板移除那一行（键控替换无删除语义，这是唯一不新增字段的撤下方式）。
  ③图标闭集增 `circle-notch` / `check` 两枚状态图形：清单卡卡头「还在跑 / 都收场了」沿用卡片级 `icon`（不由标记推导），
  `circle-notch` 在呈现卡里随运动偏好旋转，所属插件停用即停转。
  **（2026-10-30 已被 `topos-work-card-settled-state` 修订：「还在跑」改为「有进行中的项且执行者活着」，
  新增静态 `list-checks` 一态；运行收场时 owner 重发。）**
- **焦点**：同一插件以「最新一张转录卡」（按到达次序 `viewArrival`，帧序号按运行计数、跨运行不可比）里文档序第一条为准；
  只喂活动面板的描述符不算卡。owner 侧保证持有焦点的那张卡总是最后一个发。
- **插件卡并入过程摘要**：命名空间插件的转录卡与工具卡同属「过程」，轮次收场后收进过程摘要；卡上仍有未终结标记时该轮
  不收（与现状任务清单卡一致）。**（2026-10-30 已被 `topos-work-card-settled-state` 修订：条目块只认 `running`
  标记。）**
- **活动面板**：通用投影见 `active-dock.ts`；依赖图来自目录行新增的 `dependencies`（Host `plugin.list` 投影
  `capability.dependencies` 的 id）。过渡期子代理 / 成员两类仍由 App 从转录行与工作项树算（`active-dock-legacy.ts`，C5 / C6
  删除），与通用行同关联键时一律留过渡行、且仅在替下通用行时计进总进度。
- **主会话裁定（2026-10-08）后的修正**：①活动行恢复执行者徽章——`ExtensionActivity` 增 `tags?`（≤2，执行者在前、受阻原因在后，
  与条目 `tags` 同一规则，封存校验同严），平台把它画在类别词后、与类别词同字的那一枚省掉；工作项派给非自己的执行者时带
  一枚（措辞与色调与清单卡条目的第一枚标签同一份）；身份章仍经 `avatar.seed`。②活动行离开补收起动效：内容淡出 80ms、高度
  收起 160ms `cubic-bezier(.4,0,1,1)`，下方行上移补位（`dock-presence.ts` 把刚离开的行按原位留 240ms，期间不可交互、不进读屏
  与 Tab 序列）；减少动态效果下即时移除、不留残影。
- **`work_update` / `work_waive` / `work_query` 不出摘要（证据）**：旧摘要表三条都**不是任何入参字段的原文**——`work_update`
  是「按入参 `id` 回查转录里那一项的标题」+「把入参 `status` 翻成中文状态词」拼成 `标题 → 已完成`，`work_waive` 是按 `id`
  回查标题，`work_query` 是把 `status` 翻成中文（缺席才退回 `id`）。U4 的声明式规格只能逐字取入参顶层字符串字段
  （`toolSubjectOf`），于是对合法入参 `{id: 'w-3', status: 'in_progress'}`，任何规格算出的都是 `w-3` 或 `in_progress`——
  前者是给模型看的内部标识、后者是英文枚举，都违反 `control/rules/user-facing-copy.md`，且与现状逐字不一致。三件工具的入参 schema
  确有 `id` / `status`（`test/display/tool-summary-manifest.test.ts` 钉着），问题不在字段缺席而在**现状摘要需要查表与翻译**，
  超出 U4（G 文档 K2 与 U4「需要查表的摘要超出声明式能力」已预见）。因此这三件不声明规格、不出摘要；`work_create` 的
  「标题」是入参原文，已由 manifest 声明 `summary: {from: 'input', fields: ['title']}` 逐字恢复。若要恢复另外三条，需要给 U4
  增加「值翻译表」与「同 owner 键控回查」两种能力，属于新的平台原语，另行裁决。
  **后续裁决（2026-10-08）**：不新增原语，改由 owner 发同键吸收卡恢复，见本节末「工具卡吸收」。
- **实现差异（如实记录）**：终端（CLI）对 `placement: 'activity'` 帧静默，清单卡帧按 G2 规则每帧一行。
- **会话检视列「任务」分区不迁 iframe（偏离 K9）**：G 文档 K9 裁定 C4 把该分区迁到 U12，前提是它是工作项的模块；U7 落地后
  它渲染的是**通用活动投影**（任意插件的活动行 + 平台自己的后台进程），已无工作项词汇。迁成工作项插件的 iframe 会把通用
  渲染复制一份到插件里，并丢掉其它插件的活动与后台进程。因此保留为 App 原生的通用分区（order 100 不变；主会话 2026-10-08 已接受），tasks §10 已知口子
  「会话检视分区槽生产零插件贡献」顺延给 C3c / C6-5。
- **可见文案变化（主会话 2026-10-08 已接受）**：工作项注入的回放条目改走通用 `presented`，诊断页标签沿用「任务清单」，轨迹页标题由「工作上下文」
  变为同一个「任务清单」（同一份描述只有一个 `tag`，与 C2-2 记忆条目同一处境）；面板总进度读屏名改为「活动进度」（第二轮裁决 2）。

实现验收截图（2026-10-08，`assets/render-activity-mark.mjs` 以 `MIGRATED=1` / `STATES=1` 截取
`packages/topos-app/gallery/activity-mark-{migrated,states}.html`，真实组件、不连宿主、中性合成插件）：

![S-APP-07b 实现：清单卡（亮）](assets/ux-activity-mark-v2-impl-cards-light.png)
![S-APP-07b 实现：清单卡（暗）](assets/ux-activity-mark-v2-impl-cards-dark.png)
![S-APP-08a 实现：活动面板（亮）](assets/ux-activity-mark-v2-impl-dock-light.png)
![S-APP-08a 实现：活动面板（暗）](assets/ux-activity-mark-v2-impl-dock-dark.png)
![S-APP-07c 实现：未知标记、插件停用、长文本与焦点（亮）](assets/ux-activity-mark-v2-impl-states-cards-light.png)
![S-APP-07c 实现：未知标记、插件停用、长文本与焦点（暗）](assets/ux-activity-mark-v2-impl-states-cards-dark.png)
![S-APP-08b/08c 实现：停用脚注、未知状态、无效进度、逐项进度、去重、超限（亮）](assets/ux-activity-mark-v2-impl-states-dock-light.png)
![S-APP-08b/08c 实现：停用脚注、未知状态、无效进度、逐项进度、去重、超限（暗）](assets/ux-activity-mark-v2-impl-states-dock-dark.png)
![S-APP-07/08 实现：390px 窄窗口清单卡（亮）](assets/ux-activity-mark-v2-impl-states-cards-narrow-light.png)
![S-APP-07/08 实现：390px 窄窗口清单卡（暗）](assets/ux-activity-mark-v2-impl-states-cards-narrow-dark.png)
![S-APP-08 实现：390px 窄窗口活动面板（亮）](assets/ux-activity-mark-v2-impl-states-dock-narrow-light.png)
![S-APP-08 实现：390px 窄窗口活动面板（暗）](assets/ux-activity-mark-v2-impl-states-dock-narrow-dark.png)

逐像素对照（同一份示例数据，现状基线 `ux-activity-mark-v1-baseline-*` vs 实现 `ux-activity-mark-v2-impl-{cards,dock}-*`）：
清单卡亮 / 暗的差异像素只落在标记那一列的四行——卡头与「运行中」两枚旋转图形（截图时刻的旋转相位不同）、「待办」
（静态虚线圆，07d 修正）与「已取消」（禁止圆，07d 修正）；其余（行高、内边距、焦点色带、两枚标签、状态字、淡化、
子代理卡、无标记的通用条目块）逐像素一致。活动面板差异只在第一行标题末尾的省略号（07d 修正）；身份章、类别词、状态徽章、
依赖说明行、总进度条与「1/4」逐像素一致（恢复执行者徽章后复核仍如此：示例数据里的工作项都是自己做的，不带徽章）。
执行者徽章见降级 / 并存态图首行「夜里跑一遍完整 e2e · 工作项 · 后台作业」，版式与过渡期子代理 / 成员行的执行者徽章同一套样式。07c / 08b / 08c 与 390px 窄窗口为新增态，按本节交互约定逐项核对：闭集外标记留空
且对齐、无标记块与现状相同、停用插件卡停转且有脚注、标题两行省略、窄卡标签与状态字整组折到第二行；面板未知状态中性档、
无状态无徽章、非法进度不出、「· 12/40」逐项进度、有依赖的同键只留依赖方、互不依赖同键两行都在、单插件超 12 行报数、
停用插件行移除并出脚注与「管理插件」；单插件超 12 行的超出说明在面板内滚动区下方，截图未露出，由 App 用例
（`active-dock.test.ts` 的上限与位置断言）守住。运动三帧与减少动态效果为 CSS 实现，未截图。

#### 工具卡吸收（S-APP-10，UX 初稿，2026-10-08，状态：已实现）

用户裁决（2026-10-08）：`work_update` / `work_waive` / `work_query` 的「标题 + 中文状态」摘要**用 G2 已有的吸收原语恢复**，
不新增原语。owner 在这三件工具成功完成时发一张同键展示卡（`key: 'tool:<callId>'` + `absorbsToolCallId`，只吸收回执 owner
同为工作项插件的那张工具卡），替换原工具卡；卡的外观尽量贴近现状工具卡。设计源 `packages/topos-app/gallery/tool-absorb-draft.html`
（真实组件、不连宿主），PNG 由 `assets/render-tool-absorb.mjs` 渲染；内容为示例数据。

![S-APP-10 现状：工作项工具卡（亮）](assets/ux-tool-absorb-draft-before-light.png)
![S-APP-10 吸收后：同键展示卡（亮）](assets/ux-tool-absorb-draft-after-light.png)
![S-APP-10 现状（暗）](assets/ux-tool-absorb-draft-before-dark.png)
![S-APP-10 吸收后（暗）](assets/ux-tool-absorb-draft-after-dark.png)
![S-APP-10 现状 390px（亮）](assets/ux-tool-absorb-draft-before-narrow-light.png)
![S-APP-10 吸收后 390px（亮）](assets/ux-tool-absorb-draft-after-narrow-light.png)
![S-APP-10 现状 390px（暗）](assets/ux-tool-absorb-draft-before-narrow-dark.png)
![S-APP-10 吸收后 390px（暗）](assets/ux-tool-absorb-draft-after-narrow-dark.png)

约定：

- **卡的构成**：标题「任务列表」、图标与色调取工具 manifest 声明的同一份（`list-checks` / green）；摘要逐字沿用现状：
  `work_update` 为「标题 → 中文状态词」（只改标题时只有标题、只改状态而查不到标题时不吸收），`work_waive` 为被豁免那一项的
  标题，`work_query` 为所查状态的中文词，按 `id` 查询时为那一项的标题；中文状态词与清单卡条目同一张表。正文是一段纯文本块
  ——工具交给模型的那段结果，缺省收起（与现状完成后的工具卡一致：收起时只有一行，可展开看结果）。
- **何时不吸收**：工具失败、被拒、被取消；或回查不到标题（工作项已删除、不在本会话可见范围）而摘要又需要标题。此时不发卡，
  原工具卡照常显示（只有标题「任务列表」，没有摘要）。
- **吸收的安全闸**：只吸收同一轮里、回执 owner 与卡片 owner 相同的那张工具卡（G2 / U6 规则 1），跨 owner 一律不生效。
- **回放**：这张卡写成会话扩展事件、**封存描述符**（`uiPresentation: descriptor`，`modelProjection: none`，不进模型），回放由封存
  描述符还原，不查询在线插件；插件停用后回放仍显示吸收后的卡。
- **终端**：CLI 只追加，按 G2 规则对带描述的帧打一行「任务列表 · 摘要」，工具行照常打印（吸收在终端不适用）。
- **对照**：收起态宽窗口亮 / 暗逐像素一致（差异像素 0）；390px 下吸收卡比工具卡高 1px（摘要行盒高度取整差）。展开后的正文
  不同：现状工具卡展开是入参 + 结果，吸收卡展开只有结果（入参是给模型的标识，不再摆给用户）。

**实现记录（2026-10-08）**：

- **生产者**：`@topos/plugin-work` 的 `src/tool-cards.ts` 挂在 `TOOLS_POST_EXECUTE` 上（并进工作项注入拦截器的同一次挂载、
  同一个撤销句柄，manifest 不变）；工具结局为 `ok` 时从本次运行那份工作项存储回查，给得出摘要才追加扩展事件
  `plugin.<key>.tool-card`（封存描述符、`modelProjection: none`）并发同形实时帧；给不出就什么都不写。吸收卡只是一层呈现，
  发卡失败被吞掉，不改变工具结局。
- **回放补口**：G2 的展示回执只在实时帧带 `owner`，回放发出的回执丢了它，于是回放里任何吸收都对不上（G2 时吸收没有生产者，
  这个口子没人踩到）。现由 `session/replay.ts` 让已校验的持久回执连同 `owner` 一起回放；回执本身经描述符摘要与目标事实摘要
  双重校验，owner 不是新的信任来源。
- **Wire**：验收包 `work-tool-absorb-wire`——真 catalog 激活工作项插件 → 真 Host 跑 `work_create` 再 `work_update` + 回查不到的
  `work_query` → App `surfaceRows` 只剩吸收卡与那张未吸收的工具卡；撤销插件后 `replayHistoryInto` 回放，同样两条断言照旧成立。
- **实现截图**（`gallery/tool-absorb-impl.html`：右列把实时线上的帧序喂给真实 `applyFrame`，由 `TranscriptPane` 现场算吸收，
  末尾多一次回查不到标题的 `work_query`）：右列前三行与初稿逐像素一致（亮 / 暗 / 390px 四组差异像素 0）；第四行是不吸收的
  原工具卡，只有标题「任务列表」。

![S-APP-10 实现：吸收后（亮）](assets/ux-tool-absorb-impl-after-light.png)
![S-APP-10 实现：吸收后（暗）](assets/ux-tool-absorb-impl-after-dark.png)
![S-APP-10 实现：吸收后 390px（亮）](assets/ux-tool-absorb-impl-after-narrow-light.png)
![S-APP-10 实现：吸收后 390px（暗）](assets/ux-tool-absorb-impl-after-narrow-dark.png)

### 23.10 派生会话身份 G4（U11，2026-10-08）

合并设计见 G 文档 §1.3 U11 与 §3 G4；本节只记落地时的裁决与偏差。

**格式不变，否决 `--d.<pluginKey>.<localId>`。** 通用格式定为 `<父会话>--<记号>-<本地标识>`，子代理（`sub`）
与团队成员（`member`）现有标识**逐字节不变**，盘上 v2 会话不受影响。否决 G 文档记号的理由：
①会话标识上限 128 字符（`session/log.ts`），`pluginKeyOf('@topos/plugin-subagent')` 已 32 字符，uuid 父会话 +
uuid 子代理一层即 109 字符、两层 182 字符，子代理派子代理当场超限（今天两层是 120 字符）；②成员本地标识是逐字节
转义串，含 `.` 与 `-`，不在 `[A-Za-z0-9_]` 内；③两种现有格式都要变，B1 后的开发期会话会丢子会话。

- **记号**：`[a-z]{3,16}`，由插件在 manifest `declares.derivedSessions: [{ mark, attested? }]` 登记（contract 严格
  解析，同一 manifest 内不得重复；文法与 core 各持一份，验收包逐字比对）。下限 3：转义段是 `-` 加两位十六进制，
  紧跟记号会拼出 `--xx-` 伪记号，三位起步令它永远不合文法。
- **core/protocol**（零依赖、浏览器安全）：`derivedSessionIdOf(parent, mark, localId)` 是唯一生成点，生成后立即
  `parseDerivedSessionId` 往返，三段对不上即 `TypeError`——本地标识里藏记号（`-member-x`、`x--beta-y`）伪造嵌套
  一律拒；`parseDerivedSessionId` 从右往左取第一个能切出合法三段的 `--`（跳过转义段造成的伪记号，支持派生之派生）；
  `isDerivedSessionId` 只判格式；`derivedSessionOwnersOf(declarations)` 建记号 → 插件归属表，**两个插件登记同一记号
  两边都不认**（fail-closed，不按先到者裁决）。会话标识文法 `SESSION_ID_PATTERN` 同处定义，`session/log.ts` 改引它。
- **Host**：归属表每次按 `pluginCatalogOf(host)` 的**全部条目**现建（停用插件留下的派生会话仍归它）。
  ①列表 / 统计 / 诊断的隐藏只判格式（无人认领的派生日志同样不是用户的对话）；②`run.inspect` 的子会话只收**有唯一
  登记者**的直接派生会话，`attested` 的插件给 `localId` 按作证过滤，其余按调用方担保；③`session.replay` 增可选
  `parentSessionId` / `ownerPluginId`：读派生会话、或声明了来处时，必须是已登记的派生会话、父会话相等、记号归该插件，
  否则 `DERIVED_SESSION_REJECTED`；普通会话不声明来处照常（诊断页）。`session-logs.ts` 对两个插件包的 import 归零，
  `@topos/plugin-subagent` 移入 Host devDependencies（`@topos/plugin-team` 仍被 C6 范围内的其它 Host 文件引用）。
- **observability 改名**：`ChildSessionLog.subagentId` / `ChildRunUsage.subagentId` → `localId`，`CHILD_ATTRIBUTIONS`
  的 `'report'` → `'attested'`，`SegmentScan.subagentIds` → `attestedLocalIds`。作证事件今天仍是 core 原生
  `subagent.report`（C5.3 改为扩展事件时换成通用作证字段）。
- **App**：现有子代理卡片的「查看执行记录」入口经 `readSessionReplay({ derivedFrom: { parentSessionId, ownerPluginId } })`
  声明来处；界面无变化。

**偏差（留给 C5，首个生产者同片落地）**：G 文档 U11 的 `ExtensionEvent.derivedSessionId` 封存作证字段、`DisplayBlock`
第五种 `{ kind: 'derived-session' }` 与 `SubagentLogView → DerivedSessionLogView` 本片**不做**。三者今天零生产者：
`presentation.ts` 的加块规则要求「先有一张现存的卡需要它」，而唯一的执行记录卡仍是 core 原生子代理行（C5.5 删除）；
提前落一个没有写入者、没有渲染对象的协议字段只会成为下一处 `orphanJobsOf`。宿主侧的结构校验本片已就绪，C5 的描述符块
只需把描述符所属插件作为 `ownerPluginId`、当前会话作为 `parentSessionId` 交给同一入口。

### 23.11 输入框工具条浮层扩展 UX 初稿（U13 / 硬切 C1 用量入口）

> 编号说明：§23.1–§23.10 不动，本节在末尾顺延。G 文档 §1.2 把 U13（composer addon `popover` 布局 + 上报）留给 C1。

C1 要把输入框里的上下文用量入口（工具条右侧的圆环 + 点开的用量浮层）从 App 搬给 Context owner。现有通用
`composer-addon` 槽只有一种画法——输入框**上方独立一行**的 inline iframe（桌面宠物即如此），把圆环挪过去等于改了入口
位置，而浮层也会被困在一行高的 iframe 里。因此本节新增一种**通用**画法，屏幕 **S-APP-09**，**UX 初稿 v1，2026-10-08，
状态：初稿（未经用户确认，不得写成「已确认」）**。设计源 `assets/composer-popover-addon-v1.html`（`<link>` 引真实
`tokens.css`，零颜色字面量），PNG 由 `assets/render-composer-popover-addon.mjs` 经 Playwright 无头 Chromium 真渲染；
内容均为示例数据。

**通用原语（U13，最小形状）**——平台不认识「上下文」，只认下面两样：

1. manifest：`slot: 'composer-addon'` 的 surface 可声明 `layout: 'popover'`（`popover` 只对这个槽合法，其它槽声明即整份
   清单拒收）。App 在**工具条右侧、模型选择之前**（即现状圆环的位置）画一枚通用触发钮，标题取 surface `title`；
   点开后在平台浮层里装这个 surface 的 iframe。同一时刻可有多个插件声明，按插件目录顺序并排。
2. 上报：沿用 G5 的 `surface.report`（不新立 `surface.badge`），增两个可选字段——`progress`（0–1 的有限数，平台据此把
   触发钮画成圆环；缺席时画 surface `icon`）与 `label`（≤ 60 字，触发钮的读屏名；缺席时用 `title`）。越界即整条上报拒收。
   **iframe 常驻**（浮层关着时隐藏而不卸载），否则关着的时候没人上报、圆环恒为 0——这正是现状修过的那个缺陷
   （`ContextUsagePopover` 注释里「关着也要有数」）。
3. 会话：iframe 经既有 `conversation.current`（`sessionId` / `phase`）知道当前会话与相位，经既有 `control.call` 调本插件的
   control；**何时重算由插件决定**（Context 沿用现状判据：只在「忙 / 停」两态翻转与换会话时重算，点开浮层时补一次）。
   换会话时插件丢弃迟到的旧响应。平台不新增推送通道。

现状基线（2026-10-08，基于 `5026ce78d`；真实 `ContextUsagePopover` 组件经临时夹具点开后截取）：

![S-APP-09 现状：用量浮层（亮）](assets/ux-composer-popover-addon-v1-baseline-wide-light.png)
![S-APP-09 现状：用量浮层（暗）](assets/ux-composer-popover-addon-v1-baseline-wide-dark.png)
![S-APP-09 现状：用量浮层 390px（亮）](assets/ux-composer-popover-addon-v1-baseline-narrow-light.png)

设计 v1：

![S-APP-09a 常态触发钮（亮）](assets/ux-composer-popover-addon-v1-closed-light.png)
![S-APP-09a 常态触发钮（暗）](assets/ux-composer-popover-addon-v1-closed-dark.png)
![S-APP-09b 点开：平台浮层 + 插件正文（亮）](assets/ux-composer-popover-addon-v1-open-light.png)
![S-APP-09b 点开：平台浮层 + 插件正文（暗）](assets/ux-composer-popover-addon-v1-open-dark.png)
![S-APP-09c 四种非常态（亮）](assets/ux-composer-popover-addon-v1-states-light.png)
![S-APP-09c 四种非常态（暗）](assets/ux-composer-popover-addon-v1-states-dark.png)
![S-APP-09d 插件停用（亮）](assets/ux-composer-popover-addon-v1-absent-light.png)
![S-APP-09d 插件停用（暗）](assets/ux-composer-popover-addon-v1-absent-dark.png)
![S-APP-09e 运动三帧（亮）](assets/ux-composer-popover-addon-v1-motion-light.png)
![S-APP-09e 运动三帧（暗）](assets/ux-composer-popover-addon-v1-motion-dark.png)
![S-APP-09b 窄窗口 390px（亮）](assets/ux-composer-popover-addon-v1-narrow-light.png)
![S-APP-09b 窄窗口 390px（暗）](assets/ux-composer-popover-addon-v1-narrow-dark.png)

交互约定：

- **入口**：触发钮在插件 active、后台已连上、当前有会话时出现；任一条件不满足即整枚不出、不占位（S-APP-09d）。
  外部会话或已选收件人时与现状一样随原生控件组一起隐藏。
- **主流程**：点触发钮 → 平台浮层在钮上方右对齐弹出（`topRight`），标题行（surface `title` + 关闭钮）归平台，正文是插件
  iframe，高度随插件经 `surface.report.height` 上报（G5 既有通道），宽 `min(340px, 100vw - 36px)`（与现状同）。
- **关闭与返回**：关闭钮、Esc、点浮层外、再点触发钮均关闭；关闭后焦点回到触发钮。插件在浮层打开时被停用：浮层随即关闭、
  触发钮消失，焦点回到输入框。
- **状态**（S-APP-09c）：界面未连上 →「正在载入插件界面…」；界面打不开 →「插件界面未能打开。请返回插件页检查状态后
  重试。」（两句均为平台既有说法）；插件自己的「正在计算上下文用量…」「暂时无法读取上下文用量，请稍后重试。」与现状逐字
  相同。换会话时圆环先回到未上报态（画图标或空环），新数到达后再画，不拿上一条会话的数冒充。
- **运动**（S-APP-09e）：圆环进度 180ms 缓出（与现状同）；减少动态效果时直接落到终值。浮层开合沿用平台浮层既有动效。
- **键盘**：触发钮可 Tab 聚焦、Enter/Space 打开；读屏名取 `label`（Context 上报「查看上下文用量，已使用 62.5%」，与现状同）。

可见变化（相对现状）：关闭钮从插件正文挪到平台标题行（位置重合）；浮层正文改在 iframe 里渲染（像素层面与现状逐项对照，
差异记入实现验收）；新增两种平台态（载入中 / 打不开）；插件停用时入口消失（现状是入口仍在、点开报错）。

验收映射：

| 场景                       | 屏幕      | 亮/暗 | 宽/窄    | 证据与键盘                                                        |
| -------------------------- | --------- | ----- | -------- | ----------------------------------------------------------------- |
| 常态触发钮位置与圆环       | S-APP-09a | 亮/暗 | 1440     | 与现状同位；`progress` 缺席画图标；读屏名取 `label`               |
| 点开与正文                 | S-APP-09b | 亮/暗 | 1440/390 | 正文与现状基线逐项对照；Esc/点外/再点关闭，焦点回触发钮           |
| 平台两态与插件两态         | S-APP-09c | 亮/暗 | 宽       | 平台态由用例断言状态属性；插件态文案与现状同                      |
| 插件停用 / 未连上 / 无会话 | S-APP-09d | 亮/暗 | 宽       | 不出钮、不占位、无 control 调用；打开中被停用即关闭               |
| 运动与减少动态效果         | S-APP-09e | 亮/暗 | —        | 180ms 缓出；减少动态效果即时                                      |
| 换会话与迟到响应           | —（行为） | —     | —        | 旧会话响应被丢弃；新会话 control 参数带正确 owner / 工作区 / 会话 |

未决问题（实现时按缺省落地，用户确认前不视为已确认）：

1. 同一工具条上多个插件的 `popover` 触发钮是否需要上限（缺省：不设上限，按目录顺序并排；窄窗口随工具条换行）。
2. `progress` 圆环是否需要按阈值变色（缺省：不变色，与现状同；状态判据不只靠颜色）。
3. 平台标题行是否显示插件名（缺省：只显示 surface `title`，与现状同；内部标识不外露）。

### 23.12 硬切 C1 Context 落地记录（2026-10-08）

本节只记落地时的裁决、偏差与证据；UX 初稿见 §23.11。

**事件**（design §23.3）。三条压缩事件改为 `plugin.<pluginKey>.compaction-{started,summary,finished}`（类型只由
`pluginEventType` 生成，清单 `declares.events` 的字面量由 owner 用例逐字核对）。摘要事件**载荷为空**，替换边界、
受众与正文只住在内联 `modelProjection` 的 `replace` 里——派生会话时平台只重绑通用 `replace`，载荷里若再抄一份边界
就会悄悄指向父会话；Core 的 `compaction.summary` 派生重绑特判因此删除，由合成扩展事件的用例守通用路径。三条的
`uiPresentation` 都封存为 `none`：搬迁前它们在转录里本来不出卡片，这里保持不变（若封存描述符，历史回放会凭空
多出三张卡）。代价：owner 停用时诊断页只剩通用条目，不像 Memory 那样有封存描述可还原。

**临近提醒**改发平台通用 `notice`（`level: warn`，码 `topos.context.pressure`，正文与搬迁前 App 那一行逐字相同），
App 与 CLI 删除专用分支后按 `notice` 的既有规矩显示，App 行像素不变（同为 `notice` 行、同一 `status/text/name`）。
**偏差**：CLI 此前印的是另一句（带阈值比例与折算值），现在与 App 同一句、不再带阈值；提醒本身仍带估算值与上限。

**诊断页**（U5）：owner 把三条事件投影成 `presented`，标签「压缩摘要 / 压缩过程」、说明一行取「标题 · 摘要 · 状态」、
摘要正文进文本块。同一组事件在切片前（专用条目 + 旧 App 代码）与切片后（owner 投影 + 通用渲染）各截一张，**亮 / 暗
两帧 PNG 逐字节相同**（全部正文展开；`test/replay-entries.fixture.tsx` + `replay-entries.browser.test.ts`，条目经
`TOPOS_REPLAY_ENTRIES_FILE` 传入，输入见 `assets/ux-c1-replay-entries-{before,after}.json`）：

![C1 诊断页切片前（亮）](assets/ux-c1-replay-entries-before-light.png)
![C1 诊断页切片后（亮）](assets/ux-c1-replay-entries-after-light.png)
![C1 诊断页切片前（暗）](assets/ux-c1-replay-entries-before-dark.png)
![C1 诊断页切片后（暗）](assets/ux-c1-replay-entries-after-dark.png)

**偏差**：① 一行说明的截断由 owner 做（首行、超 96 字截到 95 字加 `…`），对不含 `@` 提及的正文与 App 旧截断逐字相同；
含提及时 owner 不认识提及语法，可能切在提及中间（压缩摘要由模型生成，实际极少出现提及）。② 轨迹页随之改字：
Trajectory 的专用投影删除后，压缩记录的标题取通用描述的标签（「压缩摘要 / 压缩过程」，原为「上下文摘要 / 上下文整理」），
摘要取描述摘要——**属可见文案变化，待用户确认**（与 C2 Memory「参考记忆」同类）；Trajectory 不再按事件名认识
Context 的两条锁事件。

**用量入口**（U13，§23.11）落地：契约 `composer-addon` 槽增 `layout: 'popover'`（其它槽声明即拒收）、`surface.report` 增
`progress`（0–1）与 `label`（≤ 60 字，`SURFACE_REPORT_LABEL_MAX_LENGTH`）；App `PluginComposerToolbar` 在工具条右侧、模型选择
之前画通用触发钮，浮层 `forceRender` 常驻 iframe，标题行与关闭钮归平台；App 删除 `ContextUsagePopover`、两份
`context-usage` 模块与重算信号，输入框只留通用 `toolbarAddons` 槽。Context 新增 vite 构建的界面包
（`surface/composer`、`src/surface/*`）：轮询 `conversation.current`、按「忙 / 停」翻转与换会话重算、点开浮层（iframe 视口
从 0 变为非 0）时补一次、迟到的旧响应丢弃、只在可见时上报高度。界面不声明 `color-scheme`（App 也没声明，二者不一致
时浏览器会给 iframe 画不透明底色，实测暗色下即一块色差）。

实现验收（「实现验收」，非设计；真实 Context 界面产物经 `test/composer-popover.fixture.tsx` +
`composer-popover.browser.test.ts`，以 `TOPOS_COMPOSER_POPOVER_QUERY='surface=/@fs<仓库>/packages/<owner>/dist/surface-app/composer/index.html&surfaceId=context-usage&title=上下文用量&icon=database'`
与 `TOPOS_COMPOSER_POPOVER_CONTROL=assets/ux-composer-popover-addon-v1-impl-control.json` 出图）：

![S-APP-09 实现验收：点开（亮）](assets/ux-composer-popover-addon-v1-impl-open-light-720.png)
![S-APP-09 实现验收：点开（暗）](assets/ux-composer-popover-addon-v1-impl-open-dark-720.png)
![S-APP-09 实现验收：点开 390px（亮）](assets/ux-composer-popover-addon-v1-impl-open-light-390.png)
![S-APP-09 实现验收：关着（亮）](assets/ux-composer-popover-addon-v1-impl-closed-light-720.png)

与初稿 / 现状基线对照的偏差：正文逐项与现状基线一致（肉眼对照；夹具外框不同，未做逐像素比较）；关闭钮位置与现状重合；
平台「载入中 / 打不开」两态与插件两态由用例断言，未截图；减少动态效果为 CSS 降级，未截图。

**平台命名中性化**：CLI 状态栏窗口占用计量 `ContextUsage` → `WindowUsage`；Host 帧合并 `pending-compaction` →
`pending-coalesce`；Core 删除零消费者的 `SessionPaths.spillDir/spillFile`。owner 的三个过于通用的稳定标识改名，
免得台账关闭后的全仓标识门禁（`platform-plugin-ownership`）把平台里的普通单词当残留：能力键 `context` →
`context-management`、提示词贡献 `context` → `context-management`、拦截器 `spill` → `tool-output-spill`（座次数字不变，
验收包展开序列同步）。能力键改名不影响用户数据：该能力 `pinnedReason` 固定启用，持久化的停用集合对它不生效。

**门禁**：`plugin-acceptance/test/package/context-platform-ownership.test.ts` 扩到平台五包整棵目录（豁免桌面构建的
`plugin-catalog` / `gen` / `target`），按 Context 领域字节不分大小写扫描（包名、目录名、`compaction`、`context.pressure`、
`context.usage`、`contextUsage`、`contextPressure`、`blob_read`、旧工具名单）；Core 里自带的 Context 归属自检
（`context-tool-ownership.test.ts`）与 `@topos/ui` 的 `blob_read` 身份用例删除（前者由本门禁覆盖，后者已有合成工具的同款用例）。

### 23.13 记忆设置页放置 UX 初稿（S-MEMORY-01，v1，2026-10-08，已裁决：方案 A）

C2-7 把 App 的 `features/memory`（记忆设置页）迁入 `@topos/plugin-memory` 的隔离 surface 后，App 不得再
写「记忆」这一格与「模型与记忆」组名。诊断（`diagnostics/hardcut-c2-memory.md` §4.5）给了两种放置，本节两种
都画出对比，推荐方案 A；**用户已裁决采用方案 A**（见本节末「裁决记录」）。

状态：**UX 初稿 v1 · 2026-10-08 · 已裁决（方案 A，2026-10-08 用户裁决）**。设计源 `assets/memory-settings-surface-v1.html`（`<link>` 真实
`tokens.css`，零颜色字面量；`?frame=…&scheme=light|dark[&narrow=1]`），PNG 由 `assets/render-memory-settings.mjs`
以无头 Chromium 在 1280×800（窄窗口 390×844@2x）下渲染。示例记忆、插件与模型名均为虚构。

| 屏幕编号        | 内容                                                       | 图片（亮 / 暗；窄窗口仅亮）                                    |
| --------------- | ---------------------------------------------------------- | -------------------------------------------------------------- |
| S-MEMORY-01-A01 | 方案 A：设置弹窗一级导航「模型与能力 › 记忆」（缺省态）    | `assets/ux-memory-settings-v1-a-pane-{light,dark,narrow}.png`  |
| S-MEMORY-01-A02 | 方案 A：编辑弹层只盖住 surface 区域，焦点进出路径          | `assets/ux-memory-settings-v1-a-edit-{light,dark,narrow}.png`  |
| S-MEMORY-01-A03 | 方案 A：记忆插件停用后整格撤下、回落到「模型」并一次性提示 | `assets/ux-memory-settings-v1-a-disabled-{light,dark}.png`     |
| S-MEMORY-01-A04 | 方案 A：surface 加载失败（平台通用失败态，三段式）         | `assets/ux-memory-settings-v1-a-failed-{light,dark}.png`       |
| S-MEMORY-01-B01 | 方案 B：插件页「可配置的插件」组里的记忆卡 + 打开设置      | `assets/ux-memory-settings-v1-b-card-{light,dark}.png`         |
| S-MEMORY-01-B02 | 方案 B：920px「记忆设置」弹窗                              | `assets/ux-memory-settings-v1-b-modal-{light,dark,narrow}.png` |
| S-MEMORY-01-B03 | 方案 B：停用后卡片「已停用」、无打开设置                   | `assets/ux-memory-settings-v1-b-disabled-{light,dark}.png`     |
| S-MEMORY-01-M01 | 编辑弹层三帧与减少动态效果（两方案相同）                   | `assets/ux-memory-settings-v1-motion-{light,dark}.png`         |

![S-MEMORY-01-A01 亮色：方案 A](assets/ux-memory-settings-v1-a-pane-light.png)

![S-MEMORY-01-A02 暗色：方案 A 编辑弹层](assets/ux-memory-settings-v1-a-edit-dark.png)

![S-MEMORY-01-B01 亮色：方案 B 插件卡](assets/ux-memory-settings-v1-b-card-light.png)

![S-MEMORY-01-B02 亮色：方案 B 设置弹窗](assets/ux-memory-settings-v1-b-modal-light.png)

**两方案**

- **方案 A（新增 `'pane'` 放置 + 平台分组）**：manifest settings surface 声明 `settingsPlacement: 'pane'` 与
  `settingsGroup`（平台闭集 `'work-mode' | 'preferences' | 'model' | 'data-security'`）；App 用 surface 的
  `title/description` 生成左栏一格，右栏表头由平台画、正文是通用 `PluginSurfaceHost`。分组标题「模型与记忆」改为
  不含能力名的「模型与能力」。代价：契约新增一个放置值与一个分组字段（U16，硬切内唯一消费者）。
- **方案 B（零新原语，沿用 `'plugin'`）**：照外观页先例，记忆卡移入插件页「可配置的插件」组，点「打开设置」进
  920px 弹窗；设置弹窗左栏不再有「记忆」，「模型与记忆」组改名「模型」。代价：最常用的设置之一离开一级导航，
  从设置弹窗进来的用户在原位置找不到它，要先知道它是「插件」。

**推荐 A**，按 `control/rules/ux-design-principles.md` 的判据：

1. 入口位置不变（§4.2 同一类东西用同一套视觉语言：记忆与「模型」同为「助理凭什么工作」的配置，B 把同组两格拆到
   两个页面）；B 让一个用户每周都会去的入口多走一跳且换了心智模型（「设置」→「插件」）。
2. 两方案的编辑弹层都只能盖住 iframe 自己的矩形（A02 / B02），iframe 约束不分高下；B 还多一层模态（插件页 →
   设置弹窗 → 编辑弹层），关闭与焦点归还路径更长。
3. 停用语义两方案都正确（缺省态不摆标记：A 整格撤下，B 卡片「已停用」无按钮）；A 的回落规则需平台多实现一条
   「当前格消失时落到同组第一格」，成本小且通用。
4. A 的契约成本是一个闭集枚举值 + 一个闭集分组，平台命名不含领域词；若裁 B，契约零改动，只保留本初稿。

**交互约定（两方案共用）**：入口见上；主流程照现状 MemoryCenter（候选开关、待审核候选、全局 / 工作区记忆增改删、
修订历史）原样搬入 surface，数据经 surface `bridge` 的 control 调用落到 owner `memory.*`；编辑弹层打开时焦点进
「内容」，Esc / 取消 / 保存后回到触发行的「修改」按钮；加载中沿用通用 surface 加载态；加载失败见 A04（「重试」、
仍失败去「设置 › 诊断」）；无工作区时「当前工作区记忆」段沿用现状空态文案；390px 下导航为顶部横条（现状
`@media (max-width:640px)`），表单在 surface 高度内滚动。运动：遮罩 140 ms 线性淡入，弹层 200 ms
`cubic-bezier(.2,0,0,1)` 自上方 8px 下移、内容延迟 50 ms 淡入；收起 160 ms `cubic-bezier(.4,0,1,1)`；减少动态效果
下即时出现，被编辑的记录加 2px 左描边表明归属。

**验收映射**：A01/B01–B02 → 「真实 catalog 下设置页（或插件卡）出现记忆入口，list/create/update/remove/
proposals.*/settings.update 经 surface session 落到 owner control」；A03/B03 → 「停用后入口撤下，已打开的页面关闭并
提示」；A04 → surface 失败态；M01 → 键盘焦点进出与减少动态效果；亮 / 暗、390px 各帧见上表。

**裁决记录（2026-10-08，用户裁决）**：①采用**方案 A**（新增 `'pane'` 放置 + 平台闭集分组）；②组名定为
「**模型与能力**」；③A03 停用一次性提示文案定为「记忆已停用，相关设置已从此处移除。如需重新使用，请在「插件」页
启用。」（初稿源与 PNG 已按此文案重渲）。平台实现里该提示由 surface 标题拼出，不写能力名：
「{标题}已停用，相关设置已从此处移除。如需重新使用，请在「插件」页启用。」本节无未决问题。

**C2 落地记录（2026-10-08，与本初稿同片）**：C2-2 Memory 回放改产 `presented`——`tag`「参考记忆」、`title` 为
「本轮参考了 N 条记忆」（降级时前置「记忆检索已降级，」）、文本块逐条为已采用记忆；App 诊断页与轨迹插件的
`topos.memory.context` 特判删除。**偏差**：轨迹页空快照的摘要由「本轮没有可用记忆」变为与诊断页一致的「本轮参考了
0 条记忆」（通用 `presented` 只有一份描述，两页取同一字段）。C2-5 只为 `memory_update/remove` 声明 `fields:['id']`；
`memory_write/search` 的旧表键（`title`/`key`/`query`）从不在入参 schema 里、合法入参下从未出过摘要，故不声明，
界面与现状逐字相同（若要为二者加 `text` 摘要，属可见变化，另走 UX）。

**实现落地（2026-10-08）**：U16 契约与 App 通用一格见提交 `5e5685558`（契约 `settingsPlacement: 'pane'` +
平台闭集 `settingsGroup` + 非空 `description`，pane 只许 runtime 生命周期；回落判据只在 `settledSettingsPane`
一处）；Memory 设置页迁为 owner 隔离 surface `memory-settings`（`daa0d6770` / `3bbcb7f4f` / `963231c9a`），
App 的 `features/memory` 与平台「记忆」格删除。会话事件同片改为插件命名空间 `plugin.<pluginKey>.context` 并内联
封存模型投影与展示描述，owner 停用后回放由封存描述还原（`2419105a1`）。

**实现验收（对照 A-01..A-04，标「实现验收」）**：截图由 `assets/render-memory-settings-impl.mjs` 生成——真实
`AppSettings`（App `gallery/settings-pane-preview.html`，目录里一格合成 pane，标题 / 说明 / iframe 地址由查询参数
递入，App 不写插件的字）里挂真实 owner 界面（`@topos/plugin-memory` 的 `vite.preview.config.ts`，假 surface
client、虚构数据）。

| 帧   | 实现验收图                                                         | 与初稿的差异                                                                                |
| ---- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| A-01 | `assets/ux-memory-settings-v1-impl-a-pane-{light,dark,narrow}.png` | 无结构差异；记录卡片照现状 MemoryCenter（来源标签、时间、始终带入开关、修订号），初稿为示意 |
| A-02 | `assets/ux-memory-settings-v1-impl-a-edit-{light,dark,narrow}.png` | 遮罩只盖 surface 矩形（与初稿一致）；弹层字段照现状（内容 / 标签 / 始终带入 + 说明）        |
| A-03 | `assets/ux-memory-settings-v1-impl-a-disabled-{light,dark}.png`    | 无；提示文案为裁决文案（由 surface 标题拼出）                                               |
| A-04 | `assets/ux-memory-settings-v1-impl-a-failed-{light,dark}.png`      | 标题为「记忆设置未能加载」（由 surface 标题拼出），正文同初稿                               |

![A-01 实现验收（亮）](assets/ux-memory-settings-v1-impl-a-pane-light.png)

![A-02 实现验收（暗）](assets/ux-memory-settings-v1-impl-a-edit-dark.png)

![A-03 实现验收（暗）](assets/ux-memory-settings-v1-impl-a-disabled-dark.png)

验收中发现并已修：①iframe 内 antd 无暗色算法与品牌主色，暗色下编辑弹层白底、主按钮默认蓝——改为经
`appearance.tokens` 读平台配色写 `data-scheme`，antd 用对应算法、主色接 `--brand`；②一次性提示条被绝对定位收窄
成两行——改 `width: max-content`。**已知偏差**：iframe 内的 token 是 owner 自带的一份（取值照 App `tokens.css`），
主题包与用户字号不进入该页（与知识库等 surface 同一现状）；B 方案（插件页卡片）按裁决未实现。

### 23.14 C8 第一阶段的平台原语（U18 / U19 / U20，2026-10-08）

合并设计见 G 文档 §1.2 U18–U20 与 C8 诊断 §6–§7；本节记落地签名与偏差。

**U18 会话呈现**。core `UiPresentationV1` 增 `{kind:'agent-events', events, runId?, correlation?:{key}, portable?}`：
帧须带类型、不得冒充 `run.started/finished`、≤64 帧，`portable` 只许协议已知事件；`replayEvents` 原样展开，带 `runId`
时套中性包裹帧 `topos.replay.run-scoped-frame`（`runScopedReplayFrame/Of`，App 转录与 core 共用），`agentEvents:
'portable'` 供终端取标准等价呈现。端口为 node-api `PluginSessionPresenter.present(target, events, options)`，由生命周期
上下文 `presentation` 按贡献记录身份签发（代非 active 拒绝 `PLUGIN_PRESENTATION_UNAVAILABLE`），Host 以
`pluginEventType(<调用方>,'presentation')` 落盘、封存 agent-events + `none`，**先写后发**。
偏差：①端口挂在生命周期上下文而非 `PluginSessionAccess`（后者在 Host 不带插件身份，无法绑定命名空间）；
②`target` 显式带 `workspaceId`；③core 不把 `agent-events` 与模型判定 `none` 绑死——插件自己的模型可见事件
（External 的 message/result）可以同时封存 `operation` 与 `agent-events`，`present()` 写的事件一律 `none`；
④增 `portable` 与 `delivery: 'both'|'record'|'live'`（流式过程帧只推送不落盘）。`projectExtension` 保留为宿主本地钩子
（命令行运行边界标记），注释禁止回调插件投影器。

**U19 会话输入认领**。manifest `declares.sessionInputs`，贡献 `claim(ctx) → unclaimed | {claimed,start,abandon?} |
{queued,state}`，可选 `queue.act`；runtime `claimPluginSessionInput` 按注册序问 active 代、至多一个认领（双认领
`DUPLICATE_SESSION_INPUT_CLAIM`，两边 abandon、都不 start），认领抛错原样上抛不回落主模型；生命周期上下文
`sessionControl {adopt, owns, setPhase, ask, onStop, publishQueue, settled}` 只对本插件认领/接管的会话生效。
Host：直接提交在 `submitUserInput`（`requireModel` 之前）认领，队列放行在 `dispatchInput` 再认领；`session.queue.*`
只转给认领者；插件排空时交还会话。

**U20**。`PluginSessionPresentation` 增 `hidden?: true` / `reusable?: false`（其它值整份投影拒收），Host 列表按 `hidden`
过滤；`session.submit.annotations`（键为插件 id、≤8 项、≤16 KiB）只交给对应认领者，公开队列项原样回显。App 不写死
插件包名：附注键经 `pluginOwnerOf` 动态发现。

### 23.15 External Agent 界面迁移 UX 初稿（S-APP-11 … S-APP-17，v2，2026-10-08，初稿）

C8-6（`tasks.md` §10.13.3，诊断 `diagnostics/hardcut-c8-external-agent.md` §8）把 App 的 `features/external-agent/**`
（46 个文件）与组合层里的外部 Agent 读取改成 owner 的隔离 surface。**迁移目标是视觉等价**：现状截图为基线，迁移后
逐项对照；本节只为迁移**新增的可见态**做事前设计。状态：**UX 初稿 v2 · 2026-10-08 · 初稿**（v2 吸收了下文「裁决记录」
里的用户裁决与主会话裁定，但图本身仍未经用户确认，不得写成「已确认」）。设计源 `assets/external-agent-surfaces-v2.html`
（`<link>` 真实 `tokens.css`，零颜色字面量；`?frame=…&scheme=light|dark[&narrow=1]`），PNG 由
`assets/render-external-agent-surfaces.mjs`（缺省 `VERSION=v2`）以无头 Chromium 在 1280 宽（窄窗口 390@2x）下渲染。
现状基线由 `assets/render-external-agent-surfaces-baseline.mjs` 截取真实 App 组件（`gallery/external-{agent,mentions,monitor}-preview.tsx`，
离线夹具、模拟数据，代码基线 `bba5d974c`）。设计稿中的蓝色虚线框与角标是**标注层**（标出 iframe 归属），不是界面元素；
示例内容均为虚构。**v1**（`assets/external-agent-surfaces-v1.html` 与 `ux-external-agent-surfaces-v1-s*.png`）状态改为
**被替代**，保留作历史；基线图沿用 `-v1-baseline-*` 文件名，内容不变。

**现状基线**（亮 / 暗；`mention`、`monitor` 另有 390px）：

| 基线                   | 内容                                            | 图片                                                                            |
| ---------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------- |
| baseline-mention       | 普通会话里 `@Codex` 委派与具名回复卡            | `assets/ux-external-agent-surfaces-v1-baseline-mention-{light,dark,narrow}.png` |
| baseline-composer      | 输入框里的收件人芯片、项目目录与授权行          | `assets/ux-external-agent-surfaces-v1-baseline-composer-{light,dark}.png`       |
| baseline-bound         | 固定执行引擎会话的专用输入区（含待授权）        | `assets/ux-external-agent-surfaces-v1-baseline-bound-{light,dark}.png`          |
| baseline-monitor       | 「Agent 运行」面板（有记录）                    | `assets/ux-external-agent-surfaces-v1-baseline-monitor-{light,dark,narrow}.png` |
| baseline-monitor-empty | 「Agent 运行」面板空态「还没有 Agent 运行记录」 | `assets/ux-external-agent-surfaces-v1-baseline-monitor-empty-{light,dark}.png`  |
| baseline-center        | Agent 运行时档案页（`ExternalAgentCenter`）     | `assets/ux-external-agent-surfaces-v1-baseline-center-{light,dark}.png`         |

![基线：@ 委派与具名回复（亮）](assets/ux-external-agent-surfaces-v1-baseline-mention-light.png)

![基线：「Agent 运行」空态（亮）](assets/ux-external-agent-surfaces-v1-baseline-monitor-empty-light.png)

**设计 v2**（亮 / 暗；窄窗口仅亮）：

| 屏幕编号  | 内容                                                                          | 性质     | 裁决来源 | 图片                                                                |
| --------- | ----------------------------------------------------------------------------- | -------- | -------- | ------------------------------------------------------------------- |
| S-APP-11  | 目标态：会话页各块的绘制归属（转录卡、输入框扩展、检视分区）                  | 等价     | —        | `assets/ux-external-agent-surfaces-v2-s11-{light,dark,narrow}.png`  |
| S-APP-11b | 运行记录并入「任务监控」页签的分区（取消「Agent 活动」页签），前后对照        | 位置变化 | 用户 ②   | `assets/ux-external-agent-surfaces-v2-s11b-{light,dark,narrow}.png` |
| S-APP-12  | 固定执行引擎会话：绑定前（专用输入区）/ 绑定后（通用输入框 + 扩展身份行）     | 交互变化 | —        | `assets/ux-external-agent-surfaces-v2-s12-{light,dark,narrow}.png`  |
| S-APP-13a | 归属插件已停用：输入区先于发送禁用 + 三段式提示                               | 新增     | 主会话 ① | `assets/ux-external-agent-surfaces-v2-s13a-{light,dark,narrow}.png` |
| S-APP-13b | 归属插件已不在目录；三档文案来源（宿主只回错误码 + 插件标识）                 | 新增     | 主会话 ① | `assets/ux-external-agent-surfaces-v2-s13b-{light,dark}.png`        |
| S-APP-13c | 归属插件在场但尚未就绪（禁用发送）与启动失败                                  | 新增     | 主会话 ⑥ | `assets/ux-external-agent-surfaces-v2-s13c-{light,dark,narrow}.png` |
| S-APP-14  | 宿主重启后、owner 尚未重新发布：队列与运行记录的恢复占位（平台推断）          | 新增     | 主会话 ④ | `assets/ux-external-agent-surfaces-v2-s14-{light,dark,narrow}.png`  |
| S-APP-15  | owner surface 加载中 / 失败 / 停用（External 自有 route、输入框扩展、转录卡） | 复用 G5  | 主会话 ③ | `assets/ux-external-agent-surfaces-v2-s15-{light,dark}.png`         |
| S-APP-16  | 新建任务不复用已绑定会话（`reusable:false`）                                  | 等价     | —        | `assets/ux-external-agent-surfaces-v2-s16-{light,dark}.png`         |
| S-APP-17  | 插件停用后 `@` 候选列表底部一行提示（含显示名、说明按普通文字发送）           | 新增     | 用户 ⑤   | `assets/ux-external-agent-surfaces-v2-s17-{light,dark,narrow}.png`  |

![S-APP-11 目标态归属（亮）](assets/ux-external-agent-surfaces-v2-s11-light.png)

![S-APP-11b 运行记录并入「任务监控」（亮）](assets/ux-external-agent-surfaces-v2-s11b-light.png)

![S-APP-11b 运行记录并入「任务监控」（390px）](assets/ux-external-agent-surfaces-v2-s11b-narrow.png)

![S-APP-12 绑定前后（暗）](assets/ux-external-agent-surfaces-v2-s12-dark.png)

![S-APP-13a 归属插件已停用（亮）](assets/ux-external-agent-surfaces-v2-s13a-light.png)

![S-APP-13a 归属插件已停用（390px）](assets/ux-external-agent-surfaces-v2-s13a-narrow.png)

![S-APP-14 宿主重启后的恢复占位（亮）](assets/ux-external-agent-surfaces-v2-s14-light.png)

![S-APP-15 插件界面三态（暗）](assets/ux-external-agent-surfaces-v2-s15-dark.png)

![S-APP-17 @ 候选列表底部提示（暗）](assets/ux-external-agent-surfaces-v2-s17-dark.png)

![S-APP-17 @ 候选列表底部提示（390px）](assets/ux-external-agent-surfaces-v2-s17-narrow.png)

**调查发现（现状，影响基线）**：

1. **「智能体 → Agent 运行时」那一档今天正文为空**。档案页 `ExternalAgentCenter` 由 App 作为 `externalAgentsSlot` 递给 Team
   的界面，`e584410b2`（团队界面改走独立插件边界）删掉了这一递送，Team 侧 `CollaborationPane` 照旧画页签、正文
   `{props.externalAgents}` 恒为空。`baseline-center` 因此只能从离线夹具截取，它是「应当恢复到的样子」而不是线上现状。
2. `NewEngineSession`（「开始新的会话 · 执行引擎」弹窗）与 `use-external-workflow` 的 `taskCards`（浮动「Agent 运行」钮）
   **在 App 里零调用者**；线上的运行记录只经检视列「Agent 活动」页签（`agentActivity`，嵌入式 `WorkspaceMonitor`）出现。
   App 内**没有**创建固定执行引擎会话的入口，绑定会话只来自命令行 `topos external-agent run --session` 与旧 `session.create.engine`。

**交互约定**：

- **归属与入口（S-APP-11 / 11b）**：转录里的具名回复、轮次信息、失败卡、执行日志由 `transcript-card` 绘制；输入框里的收件人
  芯片、项目目录、授权行与轮次动作由 `composer-addon` 绘制；运行记录是「任务监控」页签里标题为「Agent 运行」的
  `conversation-inspector` 分区（§23.7 通用标题行、计数 = 未完成项、order 排在「任务」之后；「当前任务 / 整个工作区」切换与状态
  筛选在分区内；本会话有外部任务时自报 `active`，等价于现状「有任务才出现页签」）——**检视列不再有「Agent 活动」页签**
  （用户裁决 ②）；档案页为 External 自己的 `route` 页面「Agent 运行时」（主会话裁定 ③），上下文设置为 `settings`（`'pane'`，
  §23.13 U16）。平台不读任何外部 Agent DTO；实时帧 `topos.external-agent.message` 改由 U18 `agent-events` 通用呈现。
- **绑定（S-APP-12）**：输入框保持通用件，插件在顶部贡献身份行（运行时名 +「继续外部会话 / 执行中，可追加指令」）与工具条
  上的目录；不显示主模型选择（同现状 `ComposerFooter`）。停止沿用平台通用停止钮；待授权沿用平台待答卡。**绑定动作本身写入
  归属事实 `topos.session.holder`**（owner 绑定 control 内完成，先写后回执），关闭 §10 已知口子「绑定后从未提交即停用，
  首句落主模型」。
- **归属插件缺席（S-APP-13a/b，主会话裁定 ①）**：宿主拒收时**只返回错误码 `SESSION_HOLDER_UNAVAILABLE` 与归属插件标识**，不拼
  用户文字；App 与 CLI 各自按插件目录解析**界面上显示的名称**拼三段式。判据只有一处——会话日志里的归属事实对上插件目录当前
  状态，打开会话即判，不等提交。三档文字：
  1. 解析到显示名（13a）：「此会话暂时无法继续」+「此会话由「{显示名}」插件处理，该插件已停用。请打开「插件」页的「插件」页签，
     在「内置插件」一组中启用「{显示名}」后重试。」，动作「前往「插件」页」；
  2. 在目录但解析不到显示名：「此会话由一个已停用的插件处理，暂时无法继续。请打开「插件」页的「插件」页签，启用处理此会话的插件
     后重试。」，动作同上；
  3. 不在目录（13b）：「此会话无法继续」+「处理它的插件不在当前版本的插件目录中，已有记录仍可查看。如需继续这项工作，请新建
     任务。」，动作「新建任务」。

  任何一档**不得**回落到包名或插件标识。缺席时输入区整块 `aria-disabled`（草稿保留、不可发送、附件与 `@` 不可用），上方一张
  不可关闭的提示卡（`role=status`，图形 + 文字，不只靠颜色）。插件重新启用后提示卡即刻撤下、输入区恢复，焦点不跳。转录照常
  可读，转录卡底按 S-APP-07 脚注「所属插件已停用，以上为停用前的最后状态。」，插件动作撤下。

- **在场未就绪（S-APP-13c，主会话裁定 ⑥）**：归属插件已启用但尚未 active 或其输入框扩展尚未就绪：中性提示（`role=status`）、
  可编辑草稿、**禁用发送**；就绪即撤下。按 §23.7 裁定 6 不设超时；启动失败转为三段式（「重试」「前往「插件」页」，`role=alert`）。
- **宿主重启空窗（S-APP-14，主会话裁定 ④）**：「尚未发布」由**平台推断**——本代认领者尚未发布过队列快照即为尚未发布，零契约
  改动。尚未发布时在排队条位置画一行「正在恢复排队的指令…」、在「Agent 运行」分区画三条静态占位条 +「正在恢复运行状态，后台
  服务刚刚重新启动。」；**不得**画「还没有 Agent 运行记录」或让排队条消失。首个快照到达后原位替换；期间新发出的指令照常交认领者。
- **三态（S-APP-15）**：复用 §23.7 与 §23.13，不另造：加载中 = 平台标题行 + 三条静态占位条（无旋转器）；失败 = 三段式 +
  「重新加载」「前往「插件」页」，只替换出错的那一块；停用 = 入口撤下，「Agent 运行时」页面打开中被停用即离开并一次性说明
  「「Agent 运行时」已停用，相关页面已从此处移除。如需重新使用，请打开「插件」页的「插件」页签，在「内置插件」一组中启用。」；
  输入框扩展静默撤下（普通会话转 S-APP-17）；转录卡按 S-APP-07 脚注。
- **新建任务（S-APP-16）**：**等价**。现状 `new-task.ts` 以 `engine` / `hasExternalTasks` 排除复用，迁移后由 owner 投影
  `presentation.reusable:false` 给出，可见行为不变。
- **停用后普通 `@`（S-APP-17，用户裁决 ⑤）**：插件目录里有一个**已停用**、且 manifest 声明了 `@` 收件人扩展的插件时，`@`
  候选列表底部常驻一行提示（判据来自 catalog，不写死插件标识）：「「{显示名}」插件已停用，暂时无法通过 @ 选择本机 Agent 运行时，
  输入的 @ 将作为普通文字发送给当前模型。如需使用，请打开「插件」页的「插件」页签，在「内置插件」一组中启用「{显示名}」。」+
  「前往「插件」页」。解析不到显示名时：「一个提供 @ 选项的插件已停用，输入的 @ 将作为普通文字发送给当前模型。」。提示行不可
  选中（方向键跳过），按钮可 Tab 到达，候选列表以 `aria-describedby` 指向它；不弹窗、不拦发送、不进转录；手打的「@Codex」保持
  普通文字。「本机 Agent 运行时」一语属该插件的贡献描述，实现时由 manifest 提供，平台不写。
- **键盘与焦点**：提示卡动作按 DOM 顺序在输入区之前可聚焦；禁用输入区不可聚焦（`aria-disabled` + `aria-describedby` 指向提示卡
  正文）；iframe 获焦时 `Escape` 归插件。
- **窄窗口（390px）**：提示卡与 `@` 提示行的动作折行到文字下方；检视列按现状收起，「Agent 运行」分区随「任务监控」页签走。
- **长文本**：插件名过长时提示卡标题完整换行，不截断；运行时名在身份行单行省略、可访问名称保留全文。
- **运动**：提示卡出现 / 撤下 120ms 淡入淡出，不位移；占位 → 内容沿用 §23.7 的 200ms 高度生长；减少动态效果下全部即时切换。

**C8-6 实现项（由裁决与调查发现转来）**：

1. 宿主 `SESSION_HOLDER_UNAVAILABLE` 拒收改为只带错误码 + 归属插件标识，删除 `SESSION_HOLDER_UNAVAILABLE_MESSAGE` 作为用户文字的
   用途；App / CLI 按上文三档拼文字（主会话裁定 ①）。
2. 插件目录标题按术语表统一为「Agent 运行时」（现 `capability.title` / `cliCommands[].title` 为「外部 Agent」），本节全部图与文字
   已按新名称绘制（主会话裁定 ①）。
3. 「Agent 运行时」档案页由 External 提供自有 `route` 页面，Team 的「Agent 运行时」页签撤掉（C6 照此，主会话裁定 ③）。
4. **回归修复**：「智能体 → Agent 运行时」页签自 `e584410b2` 起正文为空（调查发现 1）。随第 3 项修复，并补用例：External 启用时
   档案页正文非空、停用时入口撤下；在第 3 项落地前若需先止血，恢复为平台 route 承载同一页面。
5. **`NewEngineSession` 零调用者**（调查发现 2）。**建议确认删除**，不接回：①它是「先选执行引擎、再建会话」的独立弹窗，与
   S-APP-12 的通用输入框 + 扩展身份行是两套入口；②固定执行引擎会话今天只来自命令行，App 内的委派已由普通会话 `@` 覆盖；③接回需要
   另一轮 UX（入口位置、与「新建任务」的关系），不应夹带在迁移里。若产品要在 App 内建这类会话，另起 change 设计 owner 自有入口。
   浮动 `taskCards` 同理随迁移删除。
6. 绑定动作即写入归属事实（S-APP-12），是本片第一项实现。

**验收映射**：

| 场景                               | 屏幕                         | 亮/暗 | 宽/窄    | 键盘、长文本与其它                                                 |
| ---------------------------------- | ---------------------------- | ----- | -------- | ------------------------------------------------------------------ |
| 迁移后会话页与现状等价             | S-APP-11 + baseline-*        | 亮/暗 | 1280/390 | 逐项对照基线；App 不 import 任何外部 Agent 组件或 DTO              |
| 运行记录并入「任务监控」           | S-APP-11b + baseline-monitor | 亮/暗 | 宽/窄    | 「Agent 活动」页签不再出现；分区卡片与基线等价；排序在「任务」之后 |
| 绑定会话输入框改为通用件 + 扩展    | S-APP-12 + baseline-bound    | 亮/暗 | 宽/窄    | 停止、待答卡位置同普通会话；绑定即写归属（停用后首句不落主模型）   |
| 归属插件停用 / 不在目录            | S-APP-13a / 13b              | 亮/暗 | 宽/窄    | 打开会话即禁用；三档文字不出现包名或插件标识；重新启用即恢复       |
| 归属插件启动中 / 启动失败          | S-APP-13c                    | 亮/暗 | 宽/窄    | 发送禁用、草稿保留；`role=status` / `role=alert`；无旋转器         |
| 宿主重启后队列与运行记录空窗       | S-APP-14                     | 亮/暗 | 宽/窄    | 本代未发布即占位，不得出现空态文案；首个快照原位替换               |
| owner surface 加载中 / 失败 / 停用 | S-APP-15                     | 亮/暗 | 宽       | 与 §23.7 / §23.13 同一实现；档案页为 External 自有 route           |
| 新建任务不复用已绑定会话           | S-APP-16                     | 亮/暗 | 宽       | 行为等价，由现有 `new-task` 用例改判据来源                         |
| 停用后 `@` 候选列表底部提示        | S-APP-17                     | 亮/暗 | 宽/窄    | 提示行不可选中、按钮可 Tab；不拦发送；解析不到显示名走降级文字     |

**裁决记录**：

- **用户裁决（2026-10-08）**：② 运行记录并入「任务监控」页签作为一个分区，不保留独立「Agent 活动」页签（→ S-APP-11b）；⑤ 插件
  停用后在 `@` 候选列表底部加一行提示，含插件显示名，说明 `@` 将作为普通文字发送（→ S-APP-17，文案按 `control/rules/user-facing-copy.md`
  定稿如上）。
- **主会话裁定（2026-10-08）**：① 宿主只返回错误码 + 归属插件标识，提示文字由 App / CLI 按 catalog 解析显示名拼出，解析不到用
  通用降级文字、不回落包级标识；三段式第三段按 v1 的修正；插件目录标题统一为「Agent 运行时」（→ S-APP-13a/b、实现项 1–2）；
  ③ 档案页由 External 自出 owner 页面，不放在 Team 的页签里（→ S-APP-15、实现项 3）；④ 「尚未发布」由平台推断，本代 owner 尚未
  发布过即为尚未发布（→ S-APP-14）；⑥ 插件启用但未就绪时禁用发送（→ S-APP-13c）。
- 调查发现的两项现状缺陷记为实现项 4、5（主会话 2026-10-08 指示）。

**仍未决**：无设计层未决项。实现项 5 的「确认删除 `NewEngineSession`」是本稿建议，待主会话确认。

**v2 修订（2026-10-10，实现前裁决）**：

- **用户裁决 ⑦ 外部任务详情 = 平台面板（选项 A）**。详情（用量 / 输入 / 日志 / 差异 / 合并 / 交接 / 续接暂停）的入口迁入
  owner 的 `transcript-card` 与 `conversation-inspector` 隔离界面后，iframe 盖不住整个 App，抽屉画不出来。裁决：新增通用能力
  `surface.openPanel { surface, input }`——只许打开**调用方插件自己**声明的 `conversation-overlay` 槽界面，`input` 为受限小 JSON
  （序列化后 ≤ 4 KiB），面板位置与外框由 App 决定，面板经 `surface.panel` 读回这份 `input`。该槽增声明 `launch: 'surface'`：
  仅由本插件界面打开、**不在工作栏出按钮**。外观与现状右侧抽屉等价（贴右、遮罩、Esc 与关闭钮收起），因此不另画屏；
  插件停用时面板随入口撤下。否决：B 跳到「Agent 运行时」页面（看一次详情就离开会话）、C 就地展开（以折叠解决「多」）。
- **用户裁决 ⑧ 引导页「使用 Agent 运行时」按钮删除**（模型步骤不再提供外部运行时捷径；`@` 委派照常可用）。
- **实现偏差 1（主会话接受）**：外部轮次的具名回复不整张交给 iframe。owner 命名空间实时帧带一组中性**发言者**字段
  （名称、产品种子、挂名、目录），App 的通用轮次组件照现有段头与正文绘制（与基线同、工具行仍归同一段、不受实例载荷
  64 KiB 限制）；owner 的 `transcript-card` 实例卡只画轮次脚注（用量 / 查看详情）。S-APP-11 图中「transcript-card」虚线框
  应理解为只覆盖脚注一行。
- **实现偏差 2（主会话接受）**：`composer-addon` 新增放置位（命名不含领域词）——框内顶部一行（身份 / 收件人）、工具条
  `popover`（目录选择，既有布局）、框内底部一行（授权）；新增通用能力「读草稿开头收件人」与「写本插件的提交附注
  `annotations[owner]`」（只写调用方自己的键，跨 owner 读写一律拒绝、fail-closed）；通用规则：草稿开头的收件人来自插件 `@`
  来源时，隐藏主模型的工作区与沙箱选择（与现状 `ComposerFooter` 同）。三处位置与 S-APP-11 / S-APP-12 图一致，不另画屏。

#### C8-6 App 界面迁移实现记录（2026-10-10，分支 `feat/plugin-hardcut-external-agent-app`）

**平台原语**（命名不含领域词）：

- 归属插件处境（S-APP-13a/b/c）：宿主拒收只回 `SESSION_HOLDER_UNAVAILABLE` + `details.pluginId`；新增 `session.holder` 只回归属
  插件标识。core/protocol `sessionHolderNotice`（三档，不回落标识），App 打开会话即问、对上目录状态**与启停开关**（下次运行才生效
  的插件关掉后运行状态仍在跑，宿主已按开关拒收）：停用 / 不在目录整块 `inert`（草稿保留），启动中禁发送，启动失败给「重试」；
  CLI 按本次目录解析显示名拼一行。召唤被拒 `SUMMON_SESSION_HELD` 同样由 App 按显示名拼（`summonSessionHeldNotice`；CLI 没有召唤，不涉及）。
- 恢复空窗（S-APP-14）：归属插件本代在场、尚未发布队列快照 ⇒ queue 信封带 `restoring`，App 在排队条位置画占位；attach 时从日志
  读出归属事实。**依赖 owner 激活后对持有的会话发布一次快照（空也发）**，否则占位不撤（交接给行为部分）。
- `@` 停用说明行（S-APP-17）：判据来自目录与启停开关；来源标题由清单提供；说明行不是候选（内层 `role=listbox` +
  `aria-describedby`）。
- `speech` 帧（偏差 1）：命名空间帧载荷 `speech { messageId, text, done, replace, channel, status, speaker{name, product, label,
where} }`，App 通用轮次组件照画；行标识含 owner 键；App 不再按名字认任何私有帧。External 改发 `plugin.<key>.speech`，轮次开跑另发
  一张键控实例 `plugin.<key>.turn`（`turn-footer` 界面画用量与「查看详情」）。
- 输入框扩展（偏差 2）：`composerPlacement`（above/top/bottom）、`composerVisibility`（always/addressed/**held**——固定会话里的身份
  行与目录只看会话归属，为此在初稿两档之外补了这一档）、`@` 来源 `insert: recipient`、`composer.draft` / `composer.annotate`（只对
  调用方说它自己的收件人、只写它自己的附注；两家撞同一收件人标识即谁都不认）、`surface.report.caption`。提交附注取代
  `externalProject`，队列原样回显。
- 插件面板（裁决 ⑦）：`surface.openPanel` / `surface.panel`、`conversation-overlay.launch: 'surface'`；App 画成右侧抽屉，只开调用方
  自己的面板；会话内界面另可经 `navigation.targets` 拿到**本插件自己**的页面句柄。

**External 的八块界面**：`agent-runtimes`（route）、`agent-conversation`（settings pane，work-mode 组）、`agent-runs`（inspector，
order 150 排在「任务」之后，when-active，未完成计数，详情开面板）、`task-details`（面板）、`turn-footer`（transcript-card）、
`grant-row`（bottom/addressed）、`session-identity`（top/held）、`session-directory`（popover/held，触发钮短名经 caption）；`@` 来源
`local-runtimes`（control `external-agent.mentions.list`）。界面取数一律经本插件 control，刷新订本插件监控主题（替代 App 的
`WORK_DELTA_EVENT` 判据）。插件标题与 CLI 命令标题统一为「Agent 运行时」。

**App 删除**：`features/external-agent/**`、`use-external-workflow`、`ExternalComposer` 分支、`RecipientOptions`、授权行与目录、
「Agent 活动」页签、浮动 `taskCards`、`NewEngineSession`、引导页按钮（裁决 ⑧）、设置「Agent 对话」平台格、会话 `engine` /
`hasExternalTasks` / `externalProject` 一路、对 `@topos/plugin-work` 的依赖；Team 页签里的空正文槽与 `@topos/ui` `externalAgentsSlot`。

**对照截图**（`assets/render-c8-6-impl.mjs`，`ux-c8-6-impl-*.png`，13 画面 × 亮 / 暗 / 390px）：检视分区、授权行、详情正文、运行时页面与
基线组件逐项同（同一份组件迁移）；13a/b/c、14、17 与 v2 初稿同。**与初稿不同处**：①轮次脚注是转录里一张独立的小卡（偏差 1，原在段尾
操作行）；②授权行里的目录不再有原生目录选择器（隔离界面拿不到，点开即输入框）；③「Agent 运行」分区在恢复空窗里走平台通用「载入中」
占位，没有 S-APP-14 那句专门文案；④固定会话的执行目录只读。

**门禁**：验收新增 `external-agent-app-domain-bytes`（App 源码 / 用例 / gallery / 配置零命中，待迁出名单为空；唯一豁免是 App 自己的退役
叫法门禁里那个词）；Work 的 App 过渡允许表删除（App 包内 Work 包名零命中）；`platform-test-tree-isolation` 的 `KNOWN_APP_DEBT` 无
External 条目。

**Wire**：`session-holder-gate-wire`（真 Host 归属事实 → 目录与开关 → 收起；拒收只回码与标识；恢复空窗到首个快照）、
`external-speech-frame-wire`（External 真帧 → App 转录；旧帧类型不再被认）、`external-agent-surfaces-wire`（真 Host 八块界面进目录且
交付得出页面、带界面会话 `plugin.call` 落到 owner、`@` 来源作为收件人登记并列出本机运行时、停用后说明行按显示名说话）。

**变异**（均逐字节还原）：忽略启停开关 App 红 1 + 验收红 1；收起不禁发送 红 2；不在目录放行 红 2；空窗判据恒假 / 忽略已发布快照
各验收红 1；`@` 说明行在插件启用时仍出现 红 1；speech 行标识去掉 owner 红 1、speech 分支短路 红 19；App 重新按名字认旧帧 验收红 1；
草稿对别家说出收件人 红 1；附注落给说不清的一家 红 1；面板交出伪造调用方 红 1；面板不核插件 红 1；会话内页面句柄不按插件过滤 红 1。

**遗留**：Host `legacy-external-session.ts`（`session.create.engine` 等，App 已不读，验收用例仍借它造固定会话，随 C8-7）；Work 行关闭仍
受平台标识残留阻塞（台账）；Team「Agent 运行时」页签结构（独立页里本就隐藏）随 Team 自行收；授权行目录无原生选择器；恢复空窗依赖
owner 主动发布首个快照。

#### Agent 运行时档案页首屏修订（S-EXT-01，v1，2026-10-12，UX 初稿，待确认）

用户实机截图暴露两处迁移回归：宿主 route 已提供页面级边距，owner surface 又重复提供一层，导致说明行和卡片相对标题二次缩进；
surface 又在外观读取完成、React 挂载之后才读取档案，首屏请求被串行化，等待时还把尚未返回的列表误画成空态。

可编辑设计源为 `assets/external-agent-runtime-readiness-v1.html`，确定性渲染脚本为
`assets/render-external-agent-runtime-readiness.mjs`。初稿保持既有两列配置卡与信息密度，只修正接缝与加载顺序：

- 宿主是页面标题、工作面和页面级边距的唯一来源；surface 根透明且不再提供页面级 padding，说明行、卡片与宿主标题共用同一左边界；
- surface 建立连接后并发读取外观与档案；档案未就绪时画与最终两列卡片同栅格、同尺寸的静态骨架，`aria-busy=true`，不画旋转器；
- 骨架原位替换为真实卡片；只有档案请求成功且列表确实为空时才显示空态，失败沿用 S-APP-15 的局部三段式错误；
- 减少动态效果下原位即时替换；常规档位也不为首屏内容增加逐卡入场动画。

![S-EXT-01 加载态（亮）](assets/ux-external-agent-runtime-readiness-v1-loading-light.png)

![S-EXT-01 内容态（亮）](assets/ux-external-agent-runtime-readiness-v1-ready-light.png)

![S-EXT-01 加载态（暗）](assets/ux-external-agent-runtime-readiness-v1-loading-dark.png)

![S-EXT-01 内容态（暗）](assets/ux-external-agent-runtime-readiness-v1-ready-dark.png)

**实现验收（2026-10-12）**：`IMPL=1` 通过同一渲染脚本截取 owner 的真实 `RuntimesPage`，亮暗两档均由平台外观令牌驱动；
surface 根不再提供横向页边距，说明行与卡片从根左边界起排。加载态由组件用例验证为静态同栅格骨架，档案预取由挂载用例验证在外观请求完成前已经启动。

![S-EXT-01 实现内容态（亮）](assets/ux-external-agent-runtime-readiness-v1-impl-ready-light.png)

![S-EXT-01 实现内容态（暗）](assets/ux-external-agent-runtime-readiness-v1-impl-ready-dark.png)

### 23.16 转录文件块 C3b（U14 `files` 文件块，2026-10-09）

**原语**。`DisplayBlock` 增第五种 `{ kind: 'files', files: DisplayFile[] }`，`DisplayFile =
{ id, name, bytes?, mediaType?, locator?, status?: 'current' | 'superseded', replaces? }`——`id` 与 `locator` 都是
owner 给的不透明值，线上没有下载地址。封存判据严格闭集（未知字段、负或非整数大小、闭集外状态、空 `replaces`
整份拒收）；App 解码器宽进：缺标识或名称整条丢、其余非法格当缺席、未知字段不带过来、一块至多 50 份，文件块
从卡片正文摘出单独交成 `Presentation.files`（`PresentationCard` 不认识它）。

**按 key 覆盖的落点是文件，不是描述**（偏差，相对 G 文档 P5「`ExtensionDisplay.key` 同 (owner,key) 替换」）：
整张描述按 key 替换会把取代者挪回旧版所在的那一轮，现状是新版出现在产出它的那一轮、旧版消失。所以规则落在
文件块的条目上，只对 `plugin.<pluginKey>.<local>` 帧生效、owner 取自事件类型：

1. 身份是 (owner, `id`)：同一 owner 的同一 `id` 后到者整条替换先到者，位置与归属的那一轮取首帧；
   不同 owner 的同一 `id` 互不相干（插件 A 改写不了、也取代不了插件 B 的文件行）；
2. `replaces: X` 把同一 owner 的 X 标成已取代（不上屏），本行记下它顶替了谁（「修改」与改前改后）；
   X 不存在时不改任何别的行；
3. 已被取代的文件因重连重放再收到发布帧时不复活——判据取自「有没有同一 owner 的行声明顶替了它」；
4. 描述除文件块外没有别的正文时不另画卡片；有就照常画卡（文件仍进文件区）。

owner（资料库插件）的发布帧 `display` 是一个文件块；取代帧也带 `display`，文件块里是**取代者**那一份并带
`replaces`，所以只有取代帧（External 版本恢复补发）也画得出那一行。owner 自己的 `artifact` / `id` / `by`
两格不变（资料库页实时补行与版本恢复仍读它们，C3c 随资料库页迁走）。CLI 通用渲染：带文件块的描述在
`标题 · 摘要 · 状态` 之后逐份接 `名称 · 大小`，已取代的不打（终端只追加，改不了打出去的行）。

**回放**。文件块走跑完就散的 agent 帧，不进会话日志；重开历史会话时文件区由组合根按会话查一次文件来源补
（`TranscriptPane.files: TranscriptFileRecord[]`，今天由 `session-files.transcriptFilesOf` 从资料库会话查询映射，
C3c 换成通用文件来源）。转录不认识记录从哪来；补行与实时行按不透明 `id` 去重（不带 owner：补行说不出 owner，
撞号时少补一行是降级不是越权）。owner 撤销后查询不可用即无补行（明确降级）；External 封存进日志的文件帧回放后
照样进文件区（帧内联描述，不查 owner）。

**本地预览兜底删除**。转录从前在没给 `onOpenFile` 时自立一份资料库页浮层（预览 + 解释），产线从不走到
（组合根总给 `onOpenFile`）；它随资料库页留在资料库一侧，没给即文件不可点。通用文件预览（预览档、解码、正文、
逐行差异）迁为 `features/file-preview`，截断提示迁 `shared/ui/FileTruncationNotice`，缩略图契约另立 `FileThumbnail`。

**前后截图等价**（`test/file-shelf.fixture.tsx` + `file-shelf.browser.test.ts`，同一段帧链：两份文档、两张图、
一次取代、超上限的一轮；只有帧的线上编码由用例夹具换成文件块）：亮/暗 × 1100/620 宽与展开差异档六张图切片前后
**逐字节一致**（品牌头像在两次运行间有一像素级解码抖动、与文件块无关，截图时遮掉），无需 UX 初稿。
切片前一侧在提交 `d6acf83e5` 上以 `TOPOS_FILE_SHELF_SHOTS=<目录>` 出图。
收尾复核（切片后同一提交重跑三次）：前五张逐字节复现；暗色差异档在同一份代码的多次运行之间也会变，差异只在
卡片圆角抗锯齿的十几到二十几个像素、每通道 ±1，属栅格化抖动，不是呈现差异。

![C3b 切片前（亮，宽）](assets/ux-c3b-file-shelf-light-1100-before.png)
![C3b 切片后（亮，宽）](assets/ux-c3b-file-shelf-light-1100-after.png)
![C3b 切片前（暗，窄）](assets/ux-c3b-file-shelf-dark-620-before.png)
![C3b 切片后（暗，窄）](assets/ux-c3b-file-shelf-dark-620-after.png)
![C3b 改前改后差异（亮）](assets/ux-c3b-file-shelf-diff-light-after.png)

### 23.17 硬切 C5 Subagent 落地记录（2026-10-09）

分支 `feat/plugin-hardcut-subagent`。合并设计见 `diagnostics/hardcut-c4-c5-work-subagent.md` §5；本节记落地结果、
截图对照与未关闭的原因。

**落地**：

- **owner**：报告改为 `plugin.<pluginKey>.report` 扩展事件，写入时内联封存模型投影（包裹全文逐字）、历史卡描述符、
  作证 `derivedSessionId` 与计量 `metric: {key: 'expert-dispatch', label: 专家}`；线上只有 owner 的键控卡（开始 / 收尾各
  一张，键 = 子代理标识 = 工作项标识，`correlation.key` 同值、带 U7 活动摘要与 U11 执行记录入口块，`absorbsToolCallId`
  吸收派出它的那张工具卡）；manifest 登记 `declares.metrics`（标题「Agent · 子代理」）。
- **U11 三件零生产者原语随首个生产者落地**：`ExtensionEvent.derivedSessionId`（写入期只许指向本会话派生的会话）、
  `DisplayBlock` `{kind:'derived-session', sessionId, label, title, subject, settled?}`（封存校验要求派生格式与三段称呼）、
  App 通用 `DerivedSessionLogView`（`DerivedSessionLogProvider port` / `DerivedSessionLogEntry`；端口缺席或父会话 ≠ 当前
  会话即不摆入口；读时以卡片 owner 为 `ownerPluginId`、当前会话为 `parentSessionId` 经 `session.replay` 由宿主核对）。
  另增 `text` 块 `format: 'callout'`（一句必须被读到的说明，App 与过程卡收场原因同一块样式，CLI 接到同一行末尾并升 warn）。
- **G5 计量**：`SessionStats.metrics`（按插件键 + 计量键）替代 `SubagentStats`；Host `stats.overview` 按目录配上 owner 登记
  的标题（`stats-metrics.ts`，登记了没计过的给零次卡），App 资料页每张画一张排行卡，文案逐字为「Agent · 子代理共 N 次」。
- **平台删除**：core `protocol/subagent.ts`（含 `continuable`）与三个已知事件、`SubagentReportEvent`、会话→AgentEvent 重放投影、
  `'subagent-report'` 回放档；CLI 专用翻译行、脱敏条目、死环境键；Host / CLI / App 的依赖与别名；App `'subagent'` 行种类、
  `transcript-subagent.ts`、派发让位闸、活动面板子代理分支、`SubagentLogView`；UI 执行者措辞表两键。gallery 改用中性合成
  执行者卡。
- **Wire**：验收包 `host/subagent-cards-wire`（真 catalog → 真 Host 真派出 → 两张键控卡 → App 转录吸收派发卡 → 报告作证与
  计量落盘 → `statsOverview` 计量卡 → 撤销插件后回放封存历史卡）、`cli/subagent-cards-cli-wire`（`topos run` 打行、撤销后
  `topos replay` 由封存历史卡打行）、`host/subagent-event-replay-wire`（诊断页 owner 投影 / 空目录 / 撤销）。
- **补修**：App `asStatsOverview` 此前丢掉 `metrics`，资料页那张排行卡在真实应用里不出现（单测直接吃 `ProfileView` 看不出）；
  已改为逐张防御性解码并补 RPC → 设置页用例。

**截图对照**（`assets/ux-c5-parity-*`；同一份示例数据，左为切片前 `bba5d974c` 的旧组件吃旧帧，右为 owner 真实生产函数算出的
描述符经命名空间帧进新 App；临时夹具不入库）：

![C5 切片前：子代理卡（亮）](assets/ux-c5-parity-before-cards-light.png)
![C5 切片后：子代理卡（亮）](assets/ux-c5-parity-after-cards-light.png)
![C5 切片前：子代理卡（暗）](assets/ux-c5-parity-before-cards-dark.png)
![C5 切片后：子代理卡（暗）](assets/ux-c5-parity-after-cards-dark.png)
![C5 切片前：活动面板（亮）](assets/ux-c5-parity-before-dock-light.png)
![C5 切片后：活动面板（亮）](assets/ux-c5-parity-after-dock-light.png)
![C5 切片前：执行记录读取失败（亮）](assets/ux-c5-parity-before-log-fail-0-light.png)
![C5 切片后：执行记录读取失败（亮）](assets/ux-c5-parity-after-log-fail-0-light.png)

- 活动面板亮 / 暗逐像素一致（差异像素 0；两侧都带四项工作项活动行，依赖方去重后留子代理行，总进度同为 1/4）；
- 实时四张卡（运行中 / 已完成 / 失败带原因 / 已中断）、段头「子代理运行中」、执行记录入口位置逐像素一致；
- 执行记录弹窗四态（加载 / 有记录 / 空且未收尾 / 读取失败）文字与结构逐字相同，像素差只在个别字形的抗锯齿（同侧连拍差异 0，
  但两侧 DOM 文本与标记长度相同，未定位到布局差）；
- **差异（未关闭原因之一）**：**历史卡的状态字色调**。切片前历史子代理卡按终态着色（已完成 = 次要文字色、失败 = 失败色、
  已中断 = 半透明前景）；切片后历史卡刻意不带活动摘要（否则会进活动面板、把总进度凭空抬高），而平台状态字色调只随
  `activity.status` 走，于是历史卡的状态字落到缺省色——已完成那一档差 40–47 级灰度，失败那一档会丢掉失败色。
  修法需要裁决（二选一）：①给 `ExtensionDisplay` 增卡级 `status`（同一个六值闭集，只管卡头状态字色调，不进活动面板）；
  ②历史卡带活动摘要，同时让活动面板与总进度只数实时帧（回放行不计）。两者都是平台规则变化，按 `control/rules/ux-design-workflow.md`
  先出 UX 初稿再实现。

**未关闭**（台账 Subagent 行仍为「待迁出」）：

1. **平台领域字节 4 处**：App `tool-input.ts` 的派出 / 等待两条工具摘要（「专家称呼 · 任务首行」「等待 <称呼>」）及其用例里的
   两个工具名常量。它们要「专家标识 → 称呼」的值翻译与「入参标识 → 同 owner 键控卡」的回查，超出 U4 的声明式规格；按
   C4 的先例（§23.9「工具卡吸收」）可由 owner 发同键吸收卡恢复，但等待卡与历史回放里的派出卡都会变成另一种卡（展开后只剩结果、
   不再显示入参），属可见变化，须先裁决。
2. **删包闭包被 Team 挡住**：删 `{subagent, team, workflow}` 与验收包后，`pnpm install` 先因 App / CLI / Host 的
   `@topos/plugin-team` 依赖失败；再把这三条依赖一并去掉后，全仓 build / typecheck 只剩 App 9、CLI 4、Host 30 条错误，**全部**
   是 `@topos/plugin-team*` 模块缺失及其连带的隐式 any（Host 的 `agent-delegate` / `member-external-delegate` /
   `run-wiring-team` / `summon*`），没有一条指向子代理或 Workflow；core、desktop 与其余插件通过。待 C6 后重验。
3. 上面的历史卡状态字色调差异。

空 catalog（`test/empty-catalog.test.ts` 4 条）与 owner 行为用例（`@topos/plugin-subagent` 全量）通过。

**CLI 可见变化（接受 G2 规则）**：终端改按通用规则每帧一行「称呼 · 摘要 · 状态[ · 原因]」，开始帧也打一行（此前开始帧不打、
由工具行代说）；收尾行只摆结论首行（此前逐字打整段结论）；`topos replay` 的历史卡行只有「称呼 · 终态」，不再逐字重放报告
全文（全文仍在 `topos replay` 之外的诊断页 / 桌面端历史卡里）。

**变异**（均逐字节还原）：卡片把别家插件当来处 App 红 2；父会话不符仍摆入口 App 红 1；解码放过非派生格式 App 红 2；
作证不校验父会话 core 红 2；作证回落按本地标识认 core 红 1；回放有封存描述符仍先问在线插件 core 红 1（验收包只覆盖撤销后，
0 红）；回放不读封存描述符 core 红 1 + 验收 Host 红 1 + CLI 红 1；活动面板去重方向反转 App 红 2；CLI 说明块不进行 红 1；
计量卡按计量键后缀认领 Host 红 1（验收包真实目录只有一个登记者，0 红，故补合成双插件用例）。

#### 卡级状态与派出 / 等待吸收卡（S-APP-18，UX 初稿，2026-10-09，状态：已实现）

用户裁决（2026-10-09）解决上面两项待裁决差异。设计源 `packages/topos-app/gallery/derived-cards-draft.html`（真实组件、
不连宿主、中性合成插件），PNG 由 `assets/render-derived-cards.mjs` 渲染；内容为示例数据。左列现状、右列目标。

**① 卡级 `status`**：`ExtensionDisplay` 增 `status?`，取值沿用 §23.9 的六值闭集（`done | running | pending | blocked | failed |
stopped`），封存校验与活动摘要同严；平台按它给卡头状态字着色（与实时卡同一套色：运行中蓝、受阻琥珀、失败失败色、完成次要
文字色、停止半透明前景）。它与 `activity.status` **互不替代**：卡级 `status` 只管卡头色调、不进活动面板与总进度；卡片没有卡级
`status` 时才回落到现状规则（随 `activity.status`）。子代理历史卡填写它（completed→done、failed→failed、interrupted→stopped），
「已完成」「失败」「已中断」的色调回到切片前。草图右列用同值活动摘要模拟色调（两者着色规则相同）。

![S-APP-18a 现状：历史卡（亮）](assets/ux-c5-history-draft-before-light.png)
![S-APP-18a 目标：历史卡（亮）](assets/ux-c5-history-draft-after-light.png)
![S-APP-18a 现状（暗）](assets/ux-c5-history-draft-before-dark.png)
![S-APP-18a 目标（暗）](assets/ux-c5-history-draft-after-dark.png)
![S-APP-18a 现状 390px（亮）](assets/ux-c5-history-draft-before-narrow-light.png)
![S-APP-18a 目标 390px（亮）](assets/ux-c5-history-draft-after-narrow-light.png)
![S-APP-18a 现状 390px（暗）](assets/ux-c5-history-draft-before-narrow-dark.png)
![S-APP-18a 目标 390px（暗）](assets/ux-c5-history-draft-after-narrow-dark.png)

**② 派出 / 等待吸收卡**：照 §23.9「工具卡吸收」，owner 在派出 / 等待两件工具成功完成时发同键展示卡（`key: 'tool:<callId>'` +
`absorbsToolCallId`，只吸收回执 owner 同为子代理插件的那张工具卡），写成会话扩展事件、封存描述符（`modelProjection: none`），
回放由封存描述符还原、不问在线插件。

- **卡的构成**：标题、图标、色调取工具 manifest 的同一份（「派出 Agent」users-round / 「等待 Agent」hourglass，violet）；
  摘要逐字沿用现状：派出为「专家称呼 · 任务首行」，等待为被等那一名的称呼、不点名时「全部」；称呼取专家配置的职业名
  （与子代理卡同一个解析器），截到 80 字。正文两个纯文本块、缺省收起：**先是派出时的入参**（与现状工具卡折叠区同一份
  JSON），再是工具结果——展开后入参与结果都看得到，比现状工具卡（有输出时只显示输出）多给入参，信息不丢。
- **何时不吸收**：工具失败、被拒、被取消；或称呼解析不出（等待点了一个本插件不认识的标识）。此时不发卡，原工具卡照常显示
  （只有标题，没有摘要；入参仍在折叠区）。
- **派出那一张只落日志、不发实时帧**：实时那条链上派出工具卡已由子代理实时卡吸收（屏幕上本来就看不到它），再发一张会多出
  一块；回放里实时卡不在，由封存的吸收卡接替原工具卡——与现状「历史里派出工具卡 + 历史卡」的布局一致。等待那一张实时与
  日志都发。
- **平台删除**：App `tool-input.ts` 的派出 / 等待两条摘要、`ToolNameLookup` 回查与用例中的两个工具名常量，平台领域字节清零。
- **终端**：按 G2 规则对带描述的帧打一行（等待卡实时一行；派出卡只在 `topos replay` 里出现），工具行照常打印。

收起态现状与目标逐像素一致（草图同一份数据）；展开态目标多出入参块。

![S-APP-18b 现状：派出 / 等待工具卡（亮）](assets/ux-c5-tools-draft-before-light.png)
![S-APP-18b 目标：同键吸收卡（亮）](assets/ux-c5-tools-draft-after-light.png)
![S-APP-18b 现状（暗）](assets/ux-c5-tools-draft-before-dark.png)
![S-APP-18b 目标（暗）](assets/ux-c5-tools-draft-after-dark.png)
![S-APP-18b 现状 390px（亮）](assets/ux-c5-tools-draft-before-narrow-light.png)
![S-APP-18b 目标 390px（亮）](assets/ux-c5-tools-draft-after-narrow-light.png)
![S-APP-18b 现状 390px（暗）](assets/ux-c5-tools-draft-before-narrow-dark.png)
![S-APP-18b 目标 390px（暗）](assets/ux-c5-tools-draft-after-narrow-dark.png)

**实现记录（2026-10-09）**：

- **卡级 `status`**：core `ExtensionDisplay.status?: DisplayMark`，封存校验 `inSet(DISPLAY_MARKS)`（与活动摘要同严）；App 解码
  闭集外当缺席，`PresentationCard` 的 `data-status` 取 `view.status ?? view.activity?.status`；活动面板只看 `activity`，卡级状态
  不进面板与总进度（App 用例钉住）。子代理 `historyCardOf` 填 completed→done / failed→failed / interrupted→stopped。
- **吸收卡**：`@topos/plugin-subagent` 的 `src/tool-cards.ts` 挂在执行后拦截点（并进子代理已有的那次 `attach`，同一个撤销句柄），
  事件 `plugin.<key>.tool-card`（封存描述符、`modelProjection: none`）；派出那一张只落日志，等待那一张同时发实时帧。称呼：
  派出走与子代理卡同一个按名缓存的职业名解析器，等待取实时卡上用过的称呼。App 删两条摘要、`ToolNameLookup` 与转录里按键找
  种子的过渡代码，平台五包领域字节扫描为 0（宽松扫 `subagent` 也为 0）。
- **Wire**：验收包 `host/subagent-cards-wire` 增点名等待——实时等待卡被同 owner 吸收卡替下（摘要 = 实时卡称呼，正文入参 +
  结果），撤销插件后回放派出与等待两张工具卡都由封存吸收卡接替，历史卡带卡级 `status: 'done'`。
- **实现截图**（`gallery/derived-cards-impl.html`：历史卡用真实卡级 `status`；工具卡把实时帧序喂给真实 `applyFrame`、由
  `TranscriptPane` 现场算吸收，末尾多一次点了认不出标识的等待——不发卡、原工具卡照常）：历史卡实现与初稿目标亮 / 暗 / 390px
  四组差异像素 0；工具卡收起与展开两组与初稿目标逐像素一致，收起态与现状基线逐像素一致，差异只在末尾多出的那一行未吸收工具卡
  及其带来的位移。

![S-APP-18a 实现：历史卡（亮）](assets/ux-c5-history-impl-after-light.png)
![S-APP-18a 实现：历史卡（暗）](assets/ux-c5-history-impl-after-dark.png)
![S-APP-18b 实现：吸收卡（亮）](assets/ux-c5-tools-impl-after-light.png)
![S-APP-18b 实现：吸收卡（暗）](assets/ux-c5-tools-impl-after-dark.png)
![S-APP-18b 实现：吸收卡 390px（亮）](assets/ux-c5-tools-impl-after-narrow-light.png)
![S-APP-18b 实现：吸收卡 390px（暗）](assets/ux-c5-tools-impl-after-narrow-dark.png)

- **变异**（均逐字节还原）：卡级 status 不进闭集校验 core 红 2；App 解码放过闭集外 status 红 1；等待称呼解析失败仍吸收（退回标识）
  owner 红 1；吸收键忽略 owner（跨 owner 吸收）App 红 1；回放不读封存描述、改问在线插件 验收 Host 红 1 + CLI 红 1；吸收卡不封存
  描述符 验收 Host 红 1。
- **台账**：Subagent 行平台领域字节清零、两处可见差异关闭；仅剩删包闭包被 Team（C6）挡住一项，保持「待迁出」，待 C6 后重验。

### 23.18 App 团队界面迁移的呈现决策备忘（S-APP-19 … S-APP-21，2026-10-09，待裁决）

硬切 C6 第一阶段（§23.20）已把 Team 的事件、召唤、装配从 core / Host / CLI 迁回 owner；**App 侧仍有 160 个
文件带团队字节**（验收门禁 `team-platform-domain-bytes` 的待迁出名单），集中在三块。其中两块的目标外观
不能由 `control/rules/` 判定，需要用户裁决后再出初稿图、再实现；本节只列选项与推荐，**不含初稿图**（画哪一种
取决于裁决），故状态为「待裁决」，不是初稿。

**S-APP-19 成员转录卡（C6-6）**。现状：团长转录里连续的成员行被收成一块 `TeamBoard`，每位成员一张
`TeamMemberCard`（身份行带头像 / 产品标志 / 运行方式 / 工作目录、领的活、执行导轨、结论正文、收场原因），
帧来自本插件命名空间下的成员帧（过渡期 App 经 `@topos/plugin-team/browser` 读帧）。

| 选项      | 做法                                                                                                                                                                                                                          | 外观                                                                                                                                                                         | 代价 / 风险                                                                           |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| A（推荐） | Team 发**键控描述符卡**（键 = 工作项标识，`correlation.key` 同值；头像种子、两枚标签放运行方式与专家、状态、正文块放任务 / 进度 / 结论 / 收场原因，`derived-session` 块放成员执行记录入口），App 用通用 `PresentationCard` 画 | 信息不丢，版式变成与子代理卡同一套；**不再成组**（R2：成员与助手行交错时位置随帧序）、执行导轨与流光不再画在成员卡里（外部运行时的过程帧仍由 External 的呈现原语画在转录里） | 小；零新平台原语；平台领域字节清零最快                                                |
| B         | 实现 G1「转录卡片实时实例」：Host 为实时帧签发 surface handle，App 在转录里嵌 Team 的隔离 surface 画原 `TeamBoard`                                                                                                            | 可做到截图等价                                                                                                                                                               | 大：新平台原语（handle 签发、iframe 高度、转录虚拟化下的生命周期、回放语义）+ R3 风险 |
| C         | A 的变体：只给通用描述符加一格「按 `correlation` 连续成组」的容器                                                                                                                                                             | 成组保留、卡片内版式仍变                                                                                                                                                     | 中：一个新平台展示规则，需另立 UX 初稿                                                |

推荐 A：成员卡要回答的「谁、在干什么、回来没有、为什么没成、去哪看过程」五件事都有通用块承载，与 C5 的
子代理卡同一种呈现，用户在两类派生执行之间不必学两套卡片；B 的投入只换来版式等价。

**S-APP-20 团队活动分区（C6-5）**。迁成 Team 自己的 `conversation-inspector` 分区 surface，主体照搬现有
`TeamActivityPanel` 一族组件，按 §23.7 的通用约定做前后截图等价——**不需要裁决**，但数据要改由 Team 侧
物化（名册、成员状态、工作项、黑板），经 topic 推送；`active-dock-legacy` 的成员行改为成员描述符的活动摘要
（`correlation.key` = 工作项标识，与 Work 的工作项行按依赖方去重）。

**S-APP-21 启动台 / 输入区的团队入口（C6-7）**。现状有三处团队专属入口：`/` 里由 `team.list` 派生的「团队」
分区（与召唤目录的「Agent 小队」分区是同一批东西，靠去重避免两行）、输入框里对当前小队成员的 `@` 点名、
文件选择器里的团队成员选项。

| 选项      | 做法                                                                                                                                                                                        | 外观                                 |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| A（推荐） | 删除 `/` 的「团队」分区（召唤目录的「Agent 小队」分区已覆盖同一批条目、同一动作）；成员 `@` 点名与文件选择器里的成员项改由 Team 经 `@` 候选提供方贡献（与 C3c 正在做的 `@` 候选同一个原语） | `/` 少一个重复分区；`@` 列表外观不变 |
| B         | 保留「团队」分区，改由 Team 经 `appActions: composer-slash` 贡献                                                                                                                            | 不变                                 |

推荐 A：「团队」分区与「Agent 小队」分区选中后做的是同一件事（都落同一个会话召唤字段），保留两个入口只会
继续需要去重规则。`@` 点名一项须与 C3c 协调，避免两片同时改 `@` 候选来源。

裁决之后：S-APP-19 / S-APP-21 先出初稿图（亮 / 暗 × 1440 / 390，现状基线同脚本截取），再实现；S-APP-20
直接实现并补前后截图。

### 23.19 「我的文件」迁入 owner surface 与通用文件来源 UX 初稿（C3c，S-APP-25 … S-APP-28，v1，2026-10-09，状态：已裁决（三项均选 A，2026-10-09 用户裁决））

C3c 把「我的文件」页（`features/library/**`）迁进 Artifact 的 route surface（iframe），并让命令面板、`@` 候选、
会话检视「产出」分区、转录回放补行改读通用**文件来源**（U15，见下）。**目标是与现状视觉等价**；本稿只画会变的
部分，并列出不能由 `control/rules/` 判定、须用户裁决的三项。设计源 `assets/library-surface-v1.html`（`<link>` 引真实
`packages/topos-app/src/shared/theme/tokens.css`，零颜色字面量），PNG 由 `assets/render-library-surface.mjs`
经 Playwright 无头 Chromium 真渲染；内容均为示例数据。

**现状基线**（2026-10-09，`gallery/app-preview.tsx` 整壳预览、真实 App 组件、不连宿主，同一脚本 `BASELINE=1`）：

![S-APP-25 现状：我的文件（亮）](assets/ux-library-surface-v1-baseline-page-light.png)
![S-APP-25 现状：我的文件（暗）](assets/ux-library-surface-v1-baseline-page-dark.png)
![S-APP-25 现状：我的文件 390px](assets/ux-library-surface-v1-baseline-page-narrow-light.png)
![S-APP-28a 现状：命令面板「我的文件」分组（亮）](assets/ux-library-surface-v1-baseline-palette-light.png)
![S-APP-28a 现状：命令面板「我的文件」分组（暗）](assets/ux-library-surface-v1-baseline-palette-dark.png)
![S-APP-28b 现状：@ 候选「本会话产物」（亮）](assets/ux-library-surface-v1-baseline-mention-light.png)
![S-APP-28b 现状：@ 候选「本会话产物」（暗）](assets/ux-library-surface-v1-baseline-mention-dark.png)

会话检视「产出」分区的现状基线沿用 §23.7 的 `ux-inspector-slots-v1-baseline-tasks-{light,dark}.png`。

**设计**（全板 + 逐张 × 亮/暗 + 窄窗口）：

![S-APP-25 … 27 全板（亮）](assets/ux-library-surface-v1-light.png)
![S-APP-25 … 27 全板（暗）](assets/ux-library-surface-v1-dark.png)
![S-APP-25a 方案 A：入口留在原位（亮）](assets/ux-library-surface-v1-nav-a-light.png)
![S-APP-25b 方案 B：入口并入「插件扩展」（亮）](assets/ux-library-surface-v1-nav-b-light.png)
![S-APP-26a 加载中（亮）](assets/ux-library-surface-v1-loading-light.png)
![S-APP-26a 加载中（暗）](assets/ux-library-surface-v1-loading-dark.png)
![S-APP-26b 打开失败（亮）](assets/ux-library-surface-v1-failed-light.png)
![S-APP-26b 打开失败（暗）](assets/ux-library-surface-v1-failed-dark.png)
![S-APP-26c 所属插件停用（亮）](assets/ux-library-surface-v1-disabled-light.png)
![S-APP-26c 所属插件停用（暗）](assets/ux-library-surface-v1-disabled-dark.png)
![S-APP-27 页内浮层边界（亮）](assets/ux-library-surface-v1-overlay-light.png)
![S-APP-27 页内浮层边界（暗）](assets/ux-library-surface-v1-overlay-dark.png)
![S-APP-25 … 27 窄窗口 390px](assets/ux-library-surface-v1-narrow.png)

屏幕编号：`S-APP-25` 页面主体与入口（a/b 两案）；`S-APP-26` iframe 三态（a 加载中、b 打开失败与断连、c 停用）；
`S-APP-27` 页内浮层边界；`S-APP-28` 文件来源的三处消费（a 命令面板、b `@` 候选、c 会话检视「产出」与回放补行）。

交互约定（能由 `control/rules/` 判定、照此实现）：

- **页面主体**：表格、筛选、搜索、分页、多选、分栏预览、列宽拖拽、亮暗主题逐字复用现组件，目标外观与现状基线逐像素
  一致；主题跟随走既有 `appearance.tokens`。通用文件预览（`features/file-preview`）随 surface bundle 携带，不另造
  宿主预览通道（预览本来就是页内分栏，不是全窗浮层，iframe 边界不改变它）。
- **三态**（沿用 route 槽现有 `PluginSurfaceHost` 状态，不另造）：加载中整块一句「正在载入插件界面…」（`role=status`，
  无旋转图标）；打开失败「插件界面未能打开。请返回插件页检查状态后重试。」（`role=alert`）；后台服务断连沿用「后台服务
  连接中断。重新连接后将恢复此界面。」。**停用**：入口随 runtime surface 撤销而移除；停用那一刻若正停在本页，原位显示
  「「我的文件」所属插件已停用，此页面暂不可用。如需重新使用，请在「插件」页启用。」+「前往「插件」页」（与设置页停用
  文案同句式，动作真实存在）。超时沿用 §23.7 裁定 6：不设。
- **键盘焦点**：iframe 获焦时 `Escape` 归插件（页内浮层收起），不被 App 劫持；Tab 从侧栏进入 iframe 第一个可聚焦控件。
- **窄窗口（≤760px）**：与现状 390px 基线相同（工具条折行、表格横向滚动只在表格内），页面不出现横向滚动。
- **S-APP-28 文件来源**：命令面板分组标题与筛选胶囊取来源 `title`（Artifact 声明「我的文件」，与现状逐字相同）；`@` 候选
  分组「本会话产物」与检视分区「产出」是平台对「本会话产出的文件」的通用称呼，文字不变；条目、图标、排序、上限与截断交代
  不变。**来源缺席**（插件停用或没有任何插件声明来源）：面板不出现该分组与胶囊、`@` 不出现该分组、检视不出现「产出」，
  不留空洞、不显示「0」（`control/rules/ux-design-principles.md` 缺省态不摆标记）。多个来源时按插件 id、来源 id 字典序各成一组。

**通用文件来源（U15，平台公共契约）**：

- manifest `declares.fileSources: [{ id, title, list, read, thumbnail? }]`。`id` 文法同计量键；`title` 1–24 字；
  `list` / `read` / `thumbnail` 是本插件 `declares.controls` 里的方法名（解析期交叉校验，未声明即拒收整份 manifest）；
  同一 manifest 内 `id` 不重复。Host `plugin.list` 原样投影，App 只读这一份。
- `list` 入参 `{ sessionId?, workspaceId?, query?, limit }`（`workspaceId` 缺省即全部工作区，`query` 是文件名子串），
  答 `{ items: FileSourceEntry[], total }`；`FileSourceEntry = { id, name, bytes?, mediaType?, sessionId?, runId?,
workspaceId?, updatedAt, removed? }`——`id` 不透明、`removed` 表示内容已不可取回。App 解码宽进（缺 id / 名称整条丢、
  其余非法格当缺席、未知字段不带过来、一页至多 `limit` 条）。
- `read` 入参 `{ id, workspaceId? }`，答 `{ mediaType, bytes(base64), name? }`；`thumbnail` 入参同 `read` 加尺寸，答既有
  `FileThumbnail` 三档。**App 永远带着条目的 owner 调用**（`plugin.call` 显式 `pluginId`，不按方法名反查 owner）：一个文件
  只能经声明它的那个插件的来源取内容；没有 owner 的裸 id 不取（不回落到「哪个来源都试一遍」）。
- 转录回放补行 `TranscriptFileRecord` 增 `owner`，与实时文件行按 (owner, id) 去重（收口 C3b「补行去重不带 owner」）；
  实时帧里的 `files` 块按帧类型的 owner 写进本会话文件表（取代资料库页对 owner 发布帧的过渡读法）。

**用户裁决（2026-10-09，三项均选 A）**——下面三条原为待裁决项，保留原文供对照，裁决与落地细则紧随其后：

**待裁决（实现前需用户决定；未裁决前 iframe 迁移整体不动，文件来源部分照常推进）**：

1. **侧栏入口位置**。A（推荐）：manifest route surface 增通用 `navPlacement: 'primary'` + `order`，平台把它画进主导航，
   「我的文件」留在「新建任务」之后、「插件」之前，位置 / 图标 / 文字不变；代价是多一个任何插件都能用的公共字段（需要再定
   谁有资格放进主导航，建议只认发行 catalog 的 bundled 插件，与 §23.2 一致）。B：不加字段，入口随通用规则并入「插件扩展」组，
   排到「插件」之后——用户熟悉的位置会变。命令面板「前往：我的文件」随之改由 route surface 生成（两案相同）。
2. **页内浮层边界**（「这份文件怎么了」解释、删除确认）。A（推荐）：浮层留在 iframe 内，遮罩只盖页面区，侧栏在浮层打开时仍
   可点、Tab 可离开浮层；文字、按钮、`Escape` 不变。B：新增宿主浮层通道（如 `overlay.open`），遮罩照旧盖整窗——又一条公共
   bridge 契约，且浮层内容要跨进程描述。
3. **「添加到任务」的落点**。现状：先在目标工作区新建任务再把文件提及写进输入框（停在新任务的对话页）。A（推荐）：surface 调
   owner `library.attach` 后走既有 `composer.insertText`，落到「新建任务」页的输入框、发送时才建任务——不新增契约，但「先建
   任务」这一步消失。B：新增 `conversation.start` bridge 能力，行为与现状一致。

「在我的文件中查看」（`onOpenLibrary`，转录折叠行）改为打开来源所属插件声明的 route surface 的通用导航，随第 1 项一起落地。

裁决细则：

1. **入口留在原位**：route 槽新增通用 `navPlacement: 'primary'`（闭集，只有这一个值；缺省即进「插件扩展」组），声明它时
   `order` 必填（非负整数）。它只决定入口进侧栏一级；标题与图标取 manifest surface 自己的 `title` / `icon`。一级插件入口
   排在「新建任务」之后、「插件」之前，按 `order` 升序，同序按 (插件 id, surface id) 字典序；平台不认识谁是「我的文件」。
   其它槽声明 `navPlacement` / 非法值整份拒收。命令面板「前往」组同一顺序列出一级插件入口。
2. **页内浮层留在 iframe 内**：说明浮层、删除确认在 surface 内渲染，遮罩只盖页面区（与 Memory 设置页同一做法）；
   `Escape` 归插件。
3. **「添加到任务」走 `composer.insertText`**：surface 调 owner `library.attach` 拿到落进目标工作区的路径后，把文件提及
   插入当前输入框（落到「新建任务」页），不再先建任务。

**对初稿的修订**：命令面板多个文件来源**合为一组**、标题为各来源标题以「、」相连（初稿写「各成一组」），用户已接受。

#### 23.19 实现记录（第一段：文件来源，2026-10-09）

已落地（不待裁决的部分）：

- **U15 契约**：`declares.fileSources: [{ id, title, list, read, thumbnail?, explain?, reveal? }]`，解析期交叉校验
  方法必须在本插件 `declares.controls` 里（`plugin-contract/src/file-source-declaration.ts`）；**偏差**：初稿只列
  `thumbnail?`，实现另加可缺省的 `explain?`（「这份文件怎么了」）与 `reveal?`（在文件管理器中定位）——会话预览栏的
  「打开文件位置」与已清理文件的说明浮层今天就在，没有这两格它们会消失。条目另带可缺省的 `typeLabel`（预览栏头部
  那一格类型文字，平台原样显示）。Host `plugin.list` 原样投影；App 目录解码再按控制清单过滤一遍。
- **owner**：Artifact 登记来源「我的文件」，新增 `library.file-list`（只交平台条目字段，按会话 / 工作区 / 名称子串
  筛、带上限与总数，已清理的标 `removed`）与 `library.file-explain`（`{ state, text, name? }`），读 / 缩略图 / 定位
  沿用 `library.retrieve` / `library.thumbnail` / `library.reveal`。
- **App**：`features/file-sources`（来源、宽进解码、一律显式 `pluginId` 的调用、实时帧文件块按事件类型 owner 进
  本会话文件表）；`useSessionFiles` 取代 `useSessionLibrary`（无来源即不问、表清空）；`use-conversation-files.ts`
  把转录与 `@` 提及里的裸标识按**本会话见过的** owner 翻成引用（实时文件行 + 来源条目），撞号或没见过即不取、
  不问任何来源。命令面板文件一组标题取来源标题（多份来源以「、」相连，**偏差**：初稿写「各成一组」），来源缺席
  即无此组与胶囊；`@` 候选、检视「产出」与转录补行只读条目。补行 `TranscriptFileRecord.owner` 与实时行按
  (owner, id) 去重——C3b 两个口子（补行去重不带 owner、取内容 / 缩略图按裸 id）收口。预览栏与说明浮层迁为通用
  `FilePreviewPane` / `FileExplainOverlay`（工作区文件浏览器同用）。
- **截图等价**：同一脚本 `BASELINE=1` 在实现后重渲命令面板、`@` 候选、「我的文件」页亮 / 暗 / 390px 七张，与上面
  基线的像素差（33–520 像素，集中在侧栏运行中图标与流式区）与实现后自身连拍两次的差（0–520 像素、同一区域）同一
  量级，判为等价；不另入库。
- **变异**（均逐字节还原）：取内容找不到 owner 时回落到第一份来源 App 红 1；裸标识撞号仍取第一个 owner App 红 2；
  没见过的标识回落到某个来源 App 红 1；manifest 不校验方法属于本插件 contract 红 5；App 目录解码不按控制清单过滤 红 1。

未落地（等待上面三项裁决）：「我的文件」页仍是 App 路由（`features/library/**` 与其外壳接线、验收台共 27 份留在
门禁清单 `APP_RESIDUAL_C3C`）；`onOpenLibrary` / 折叠行「在我的文件中查看」仍指 App 路由；「添加到任务」仍走 App。
台账 Artifact 行因此保持「待迁出」。

#### 23.19 实现记录（第二段：「我的文件」迁入 owner 隔离界面，2026-10-09）

按三项裁决（均选 A）落地：

- **共享界面原语**：通用文件预览（`features/file-preview`）、`MarkdownBody` 一族、antd 主题 / 配色 / `use-scheme`、截断提示、分栏拖拽与几个
  小工具迁到 `@topos/ui`，App 原路径留 `export *` 转接；`tokens.css` / `markdown.css` 真身仍在 App（数十条样式审计用例按那份读），
  `@topos/ui` 以同深度相对路径 `@import` 转接，插件界面因此引到同一份 token。
- **契约**：route 槽 `navPlacement`（闭集只 `primary`，须带 `order`；其它槽或闭集外的值整份拒收）；`fileSources[].surface`（必须是本插件
  声明的 route 槽）；界面桥 `conversation.list`（只读 `{workspaceId, sessionId, title?}`）。侧栏一级插件入口排在「新建任务」之后、「插件」
  之前，按 `order` → 插件 id → surface id；命令面板「前往」组同序。首帧提示一并记下放置，下次开机首帧即在原位。
- **owner**：`plugin-artifact/src/surface` 承载页面，主体组件逐字迁入；数据全经本插件 control（`library.search-all` / `retrieve` /
  `explain` / `reveal` / `delete` / `attach`），外观经 `appearance.tokens` 落到根上（配色、字号、字体平滑）。浮层（说明、删除确认）在 iframe
  内渲染（裁决 2）；「添加到任务」存进当前工作区后经 `composer.insertText` 插入提及（裁决 3）。manifest 登记 `navPlacement: primary`、
  `order: 100`、图标 `books`（App 图标闭集补这一名）。
- **App**：删资料库路由 / 懒加载 / 空闲预取 / 宿主动作 / 实时补行 / DTO / 组合任务；`onOpenLibrary` 改为打开来源 `surface` 指向、且是该插件
  此刻在运行的 route 槽界面（目录解码与路由判定两道闸）；插件停用时原位显示 S-APP-26c 说明与「前往「插件」页」。
- **用例迁移**：页面、数据层、截断、壁纸样式与预览版面用例随页面迁入 owner（jsdom 27 份 + 真浏览器 6 条：预览居中、HTML 隔离、宿主短期
  地址、固定宽适应、图片入场、PPTX 占满）；App 侧只留平台接线（一级入口排序、路由判定、文件来源）。

**截图对照**（`assets/render-library-surface-impl.mjs`：本机服务按宿主同一份 CSP 供出界面产物，模拟承载方按 App 握手协议递端口、按方法名
应答与整壳预览同一份数据，iframe 摆在 App 路由容器同一位置；`render-library-surface.mjs` 的 `IMPL=1` 截整壳三态）：页面主体与基线裁同一块
逐像素比（每通道和差 > 6 计一像素）：亮 12、暗 32 像素（搜索框光标位与一枚图标的抗锯齿），390px 为 0；侧栏与基线比只差运行中图标的动画帧。

![S-APP-25 实现：页面主体（亮）](assets/ux-library-surface-v1-impl-page-light.png)
![S-APP-25 实现：页面主体（暗）](assets/ux-library-surface-v1-impl-page-dark.png)
![S-APP-25 实现：页面主体 390px](assets/ux-library-surface-v1-impl-page-narrow-light.png)
![S-APP-26a 实现：载入中（亮）](assets/ux-library-surface-v1-impl-loading-light.png)
![S-APP-26a 实现：载入中（暗）](assets/ux-library-surface-v1-impl-loading-dark.png)
![S-APP-26b 实现：打开失败（亮）](assets/ux-library-surface-v1-impl-failed-light.png)
![S-APP-26b 实现：打开失败（暗）](assets/ux-library-surface-v1-impl-failed-dark.png)
![S-APP-26c 实现：所属插件停用（亮）](assets/ux-library-surface-v1-impl-disabled-light.png)
![S-APP-26c 实现：所属插件停用（暗）](assets/ux-library-surface-v1-impl-disabled-dark.png)
![S-APP-26c 实现：所属插件停用 390px](assets/ux-library-surface-v1-impl-disabled-narrow-light.png)
![平台缺陷：照搬宿主 CSP 时 antd 样式被拦下](assets/ux-library-surface-v1-impl-page-host-csp-light.png)

**实测到的平台缺陷（不属本切片，另立任务）**：宿主 `/plugin-surface/` 响应的 CSP 是 `style-src 'self'`，antd 的运行时样式注入被逐条拦下
（同一脚本 `HOST_CSP=1` 实测 55 条违规、整页无样式，见上最后一张）；且响应不带 `Access-Control-Allow-Origin`，而 iframe 是
`sandbox="allow-scripts"` 的不透明源，vite 产出的 `crossorigin` 模块脚本与样式表按 CORS 取，缺这一格整页加载不出来（`NO_CORS=1` 实测）。
这两条对**所有** vite 打包、用 antd 的隔离界面（记忆设置、知识库等）同样成立。上面的实现截图放开了这两格，模拟修好之后的样子；放开方式
（每会话 nonce 交给界面配置 antd `csp`，或 `'unsafe-inline'`）是安全取舍，需裁决。

**差异与偏差（如实记录）**：

1. 页面内实时补行删除：页面开着时后台任务新产出的文件不再即时出现，进页或切类型时重拉才见（此前靠 App 收 owner 发布帧追加）。
2. 首次安装后的第一次开机：入口在目录首轮拉取到达前不出现（此前是内置一格）；之后由首帧提示在原位预涂。
3. 自定义主题包 / 壁纸档的配色与 `data-bg-image` 不进隔离界面（平台对所有插件界面都还没有这条通道）；缺省主题逐像素等价。
4. 页内浮层的遮罩只盖页面区（裁决 2）；「添加到任务」落到「新建任务」页的输入框（裁决 3）。
5. 页面的浏览器用例「勾选不做形变动画」改为守样式声明本身（owner 包不跑 App 的浏览器夹具）。

**变异**（均逐字节还原）：manifest 不校验 `navPlacement` 闭集 contract 红 1；`navPlacement` 不限 route 槽 contract 红 1；`fileSources[].surface`
不校验本插件 route 槽 contract 红 2；App 目录解码放过闭集外 `navPlacement` 红 1；「在……中查看」不核对界面属于来源插件（surface 导航打开未声明的
路由）App 红 1；目录解码放过非本插件 route 的来源界面 App 红 1。

**关闭后的平台清零与两处补漏**（台账 Artifact 行关闭即让 `platform-plugin-ownership` 对十个受保护包生效）：

- 平台十包里与 owner 稳定标识同形的字节清零：核心 / 命令行 README 里交付物、资料库与命令行的段落迁入
  `packages/topos-plugin-artifact/README.md`；预览接缝参数改名 `subject`；App 检视页签、监视模块、产物卡样式与夹具改用中性名；
  截断提示的页面变体改名 `page`。被门禁覆盖的旧所有权断言删除。host 委派读 A2A Task 的 `artifacts` 字段是协议字段名，进通用词豁免表并举证。
- **surface 贡献漏注册**：清单声明了 `runtime` 生命周期的 route 槽，激活时却没注册同 id 的 surface 贡献，运行时按「声明未兑现」把插件
  降级（`full-activation` 与 `artifact-control-wire` 实测红）。补注册，入口用例钉住。
- **共享 UI 的运行时依赖闭包膨胀**：通用文件预览迁入 `@topos/ui` 时把 monaco / mermaid / shiki / streamdown / nslide 记成了
  `dependencies`，而插件目录 staging 按 `dependencies` 闭包复制并摘要——所有依赖 `@topos/ui` 的插件（记忆、知识库、本插件）
  都拖上这批只在 vite 打包期才用的库，真实宿主纵切从约 20 秒涨到 37–58 秒、越过 30 秒超时。改为 `@topos/ui` 的
  `devDependencies`（打包期从它自己的位置解析，节点运行时从不引用），同一用例回到约 20 秒。
- 变异（均逐字节还原）：激活不注册 surface 贡献——入口用例红 1、验收 `full-activation` 红 1、`artifact-control-wire` 红 1；
  往核心源码塞一个 owner 同形词——`platform-plugin-ownership` 红 1。

### 23.20 硬切 C6 Team 第一阶段落地记录（2026-10-09）

分支 `feat/plugin-hardcut-team`。诊断 `diagnostics/hardcut-c6-team.md`（C6-1 … C6-4 与 C6-8 前半）。

**C6-2 团队目录**：`@topos/plugin-team/node` 的 `teamsDirOf(paths) = paths.dataDir('teams')`，物理位置
`<ws>/teams` 不变；core `WorkspacePaths.teams` 删除；CLI `init` 不再替插件铺演示 `TEAM.md`。

**C6-1 成员事件迁出 core**：成员四帧改为 `plugin.<key>.member-started / -status / -report / -progress`
（`@topos/plugin-team` 的 `protocol/member-frames.ts`，浏览器安全，经 `./browser` 出口），按逃生舱发出；
唤醒改为 `plugin.<key>.member-wakeup` 扩展事件，写入时内联封存模型投影（`operation`，投影只搬运 `text`）、
`uiPresentation: none`，回放由 owner `replayEntry` 产通用 `presented`（标签「协作通知」、标题为终态词、摘要为
正文首行）。core 删 `protocol/member.ts`、四个已知帧类型、`MemberWakeupEvent` 与 observability 的
`member-wakeup` 档；认领源放宽为 `ClaimedEvent = ModelVisibleEvent | ExtensionEvent`。偏差：轨迹页「协作通知」
条目的摘要由全文变为首行（全文仍在详情里）。

**C6-3 开放召唤引用（G4）**：

- core：`SummonRef = { provider, id }`，`EXPERT_PACKAGE_SUMMON_PROVIDER = 'expert-package'` 是平台唯一认识的
  来源；`SummonShape = 'agent' | 'group'`；`summonRefOf` / `sameSummonRef`；`expertPackageShapeOf`（§18 资产格式例外）。
- contract：`declares.summonProviders: [{ id }]`；node-api：`summonProviderContribution({ list(ctx), resolve(ctx, id),
remove?(ctx, id), packageGroups? })`，条目 `{ id, shape, lead, ...插件字段 }`；解释结果 `{ persona?, runtimeBinding? }`；
  `PluginRunContext` 增 `sessionId` / `environment` / `summon: { current?, select(ref) }`。
- runtime：`listPluginSummonables`（`provider` 由平台填、插件自报覆盖；形状不合或同目录重复标识整份拒收）、
  `resolvePluginSummon`（只问 `provider` 指名且当前代 active、在启用集合里的那一个；否则 `unavailable`）、
  `removePluginSummonable`、`pluginPackageGroupsAvailable`。
- Host：会话文档改名 `summon.json`，旧形状 / 旧文件名 / `TOPOS_TEAM` 初值一律按「未召唤」；`summon.list` 回
  `{ experts, groups }`（按形状分栏，插件条目与专家包同形状同标识时包赢）；`summon.select/remove` 收 `{ provider, id }`；
  召唤闸每一轮装配再过一次：提供方不在运行 `SUMMON_PROVIDER_UNAVAILABLE`（文案取目录标题，不吐插件 id），带名单的
  专家包没有 `packageGroups` 提供方 `SUMMON_NEEDS_PROVIDER`（取代原 `assertSummonCapable`）。专家包的插件投影仍不按
  启用集合裁（与迁移前同一行为）。外部运行时接管改读提供方的 `runtimeBinding`（**过渡**，C8-4 移入 External）。
- Team：`summon-provider: workspace-roster`（工作区小队 + 自建 Agent，同名小队赢；外部运行方式的档案交接管请求而
  非人格）、`expert-package-projection: package-members`（带名单专家包的名单）。
- App / ui / automation：召唤卡带 `provider`，`kind` 的取值改为 `expert | group`，目录栏 `teams` → `groups`；
  自动化任务里的召唤改存 `{ provider, id }`（旧形状拒收）。启动台 / 输入区外观不变。

**C6-4 装配归零（G7）**：Host 删 `run-wiring-team` / `team-source` / `agent-delegate` / `member-external-delegate`，
`run-wiring` 不再认识任何团队配置键；Team 的 run contribution 从 `PluginRunContext` 自物化团队与管理面配置
（`node/runtime-facts.ts`；组合根没有召唤入口时不交管理面）；成员执行体迁入 `node/member-delegates.ts`。
**成员运行时槽** `@topos/plugin-team.member-runtimes`（`cardinality: many`、进程级）：贡献
`memberRuntimeContribution({ kind, run(task) })`，`task = { profile{id,displayName,provider,command?,model?,effort?}, text,
project, access{level,extraDirs?}, member, sessionId, workspaceId, signal, onProgress? }`，回 `{ status, text, error? }`；
同一 `kind` 两个贡献者一律不选。External 已贡献 `local-cli`（`member-runtime.ts`，按对话交付），并在 manifest 声明对 Team
的可选依赖与 `consumedSlots`——因此 **Team 停用时 External 的状态是 degraded**（可选依赖缺失，平台既有规则）。CLI 删
`TOPOS_TEAM` 与团队装配：命令行不再带队（§23.4）。Host 与 CLI 对 `@topos/plugin-team` 的依赖与别名删除。

**门禁**：验收包 `team-platform-domain-bytes`（词表同诊断 §7，资产格式白名单 7 个文件，App 待迁出名单 160 个文件，
只许缩）。core / Host / CLI / desktop 的团队字节清零。

**变异**（均逐字节还原）：唤醒不封存模型投影 Team 红 3；成员帧读端不校验类型 Team 红 1；召唤条目 provider 不覆盖插件
自报 runtime 红 1；按 id 查提供方时忽略指名 runtime 红 3；提供方查找不按启用集合 runtime 红 3（Host 层同一判据与代状态
冗余，删掉 0 红，如实记录）；带名单专家包不查 `packageGroups` Host 红 1；成员运行时槽有歧义仍选第一个 Team 红 1；回放快照
缓存在撤销前（回落到已撤销 owner）验收红 1；门禁注入一个团队标识 验收红 1。

**未完成（台账 Team 行保持「待迁出」）**：App 的 C6-5 / C6-6 / C6-7（§23.18，两项待裁决）与 App 对 `@topos/plugin-team`
的依赖；因此 Work（App 的 `@topos/plugin-work/wire` 过渡入口仍被团队活动面板等使用）与 Subagent（删包闭包仍被 App 的 Team
依赖挡住，Host / CLI 已不挡）两行也不满足关闭判据。

### 23.21 硬切 C8-4 External 召唤接管落地记录（2026-10-09）

分支 `feat/plugin-hardcut-external-agent-runtime`。诊断 `diagnostics/hardcut-c8-external-agent.md` §8 C8-4。

- **node-api**：删 `PluginSummonRuntimeBinding` 与 `PluginSummonResolution.runtimeBinding`；解释结果增 `unrouted?: { message }`
  （这一位不由主模型作答，装配到它即 `SUMMON_NOT_ROUTED`，文字原样用提供方那一句）；提供方增可选
  `transition(ctx: PluginSummonTransitionContext)`，`ctx = { workspace, sessionId, previous?, next?, slots, commit() }`，`previous/next`
  只给本目录的条目。
- **runtime**：`transitionPluginSummon(registry, change, commit, enabled)`——只问在运行且实现了 `transition` 的提供方，前一位的提供方
  在外层（先收回）、后一位的在内层（再接管），同一提供方只问一次；每层 `commit` 恰好一次，否则 `SummonTransitionCommitError`。
- **Host**：`applySummon` 在改选锁内先 `resolveSummon` 校验、再 `transitionPluginSummon`（`slots` 按启用集合裁），最内层写会话文档与
  `summon.selected` 留痕；不再认识外部运行时、绑定或其事件。
- **Team**：召唤提供方的 `transition` 经成员运行时槽找承担档案运行方式的**恰好一个**贡献者调可选 `adoptSession`（G7 契约增
  `MemberRuntimeSessionRequest`），其余实现了接管的贡献者收到不带档案的请求（收回）；外部运行方式档案的 `resolve` 回 `unrouted`。
  G7 任务增 `correlationKey`（工作项标识），供 C6-6 把成员过程帧并入团队卡。
- **External**：`summon-session.ts` 承接原 Host 绑定逻辑；留痕事件改 `plugin.<key>.binding`（封存 `none`/`none`）；成员任务存
  `correlationKey` 并在每一帧 `present()` 带 `correlation.key`。召唤来的绑定**不写会话归属**：归属事实不随取消召唤撤销，写了会让
  取消召唤后的下一句被拒；External 缺席时的 fail-closed 由 `unrouted` 兜住。
- **偏差**：①~~不在召唤里的会话改选（例如固定引擎会话改召唤专家包）不再清掉固定引擎绑定——此前 Host 一律清；固定引擎会话本身由
  C8-6 删除。~~ **更正（C8-6，主会话裁定 fail-closed）**：整条归属插件的会话（日志里有 `topos.session.holder`）召唤任何一位
  一律拒绝（`SUMMON_SESSION_HELD`，`details.pluginId` = 归属插件），文字由 App / CLI 按插件目录显示名拼三段式；取消召唤照常放行。
  不再出现「召唤落了盘、说话的仍是归属插件」。②~~Team 停用时取消召唤无法通知 External 解绑（tasks「已知口子」）。~~ **已收口（C8-6）**：提供方落定时
  `commit({ delegates })` 登记代管方，提供方停用时平台取消召唤并调代管方 `session-input.release`，见 §23.23。③召唤 RPC 码 `SUMMON_RUNTIME_NOT_BOUND` 改为通用
  `SUMMON_NOT_ROUTED`；新增歧义并入 `SUMMON_NEEDS_CAPABILITY`。

### 23.22 硬切 C6 第二阶段 App 迁移 UX 初稿（S-APP-19 … S-APP-21，v1，2026-10-09，状态：已实现，执行导轨待确认）

用户裁决（2026-10-09，取代 §23.18 的待裁决）：**S-APP-19 选 B**——平台新增通用「实时卡实例」原语，成员卡迁移后与现状
**截图等价**（成组、执行导轨、流光都保留），原语命名不含领域词、跨 owner 不得替换他人的卡；**S-APP-21 选推荐**——删去 `/`
里重复的「团队」分区，`@` 点名成员改由 Team 经通用 `@` 候选提供者贡献；**S-APP-20** 迁为 Team 的会话检视分区（§23.7 槽）。

渲染：`assets/render-c6-app.mjs`（Playwright 无头 Chromium；夹具只渲染真实组件、不连宿主，样式即 App 的 `tokens.css`）。
现状基线取自既有预览：成员卡 `gallery/team-board-preview.html`、检视列与输入区整壳预览 `app.html?team=1`（召唤形状随 C6-3
改成 `{ provider, id }` / `groups` 后此前一直没跟上，本节同提交修正，否则整壳预览里根本没有团队）。新增三态的初稿夹具
`gallery/live-card-draft.html`（中性合成插件）。内容均为示例数据。

#### S-APP-19 成员转录卡 → 实时卡实例

**目标外观 = 现状**（以下四张即验收基线，实现后同脚本 `PHASE=impl` 截取逐项对照）：

![S-APP-19a 现状 / 目标（亮）](assets/ux-c6-member-cards-baseline-light.png)
![S-APP-19a 现状 / 目标（暗）](assets/ux-c6-member-cards-baseline-dark.png)
![S-APP-19a 现状 / 目标 390px（亮）](assets/ux-c6-member-cards-baseline-narrow-light.png)
![S-APP-19a 现状 / 目标 390px（暗）](assets/ux-c6-member-cards-baseline-narrow-dark.png)

**原语（平台，领域中性）**：

- 描述符增一格 `instance: { surface, group?, payload }`，只对 `plugin.<pluginKey>.<local>` 命名空间的**实时帧**、且带 `key`
  时生效；封存（落盘）描述符一律拒收这一格——实时卡本就不进会话日志，重开会话不出现，与现状同（R3）。
- **身份 = (owner, key)**：owner 由平台从帧类型解析，插件自报一律不认；同 owner 同 key 后到者整张替换先到者、位置取首帧；
  **不同 owner 的同一 key 互不相干，谁也替换不了谁的卡**。
- **成组**：同一段转录里连续的、`(owner, surface, group)` 相同的实例收成一组，由 owner 在 manifest 里声明的那个
  `transcript-card` 槽界面（`layout: inline`、`lifecycle: runtime`）画**一次**；平台经独占端口把这一组的 `[{ key, payload }]`
  推给界面（连上时一次、组内有变化即再推），**只推给 owner 自己的界面**。界面经 `surface.report` 上报高度，App 不在 iframe
  里画任何东西。`payload` 限 64 KiB（JSON 序列化后），超限即该实例按简要卡画。
- **简要卡**：实例帧上的 `title / summary / state / status / tag / avatar / blocks` 就是一张普通描述符卡，界面不可用时平台
  照它画（`PresentationCard`）。CLI 只追加，按 G2 规则对每一帧打一行「标题 · 摘要 · 状态」，不认 `instance`。

**新增可见态**（S-APP-19b–d，初稿；结构与措辞沿用 §23.7 S-APP-06 的容器语言）：

![S-APP-19b 载入中（亮）](assets/ux-c6-live-card-draft-loading-light.png)
![S-APP-19b 载入中（暗）](assets/ux-c6-live-card-draft-loading-dark.png)
![S-APP-19c 界面未能加载（亮）](assets/ux-c6-live-card-draft-failed-light.png)
![S-APP-19c 界面未能加载（暗）](assets/ux-c6-live-card-draft-failed-dark.png)
![S-APP-19d 所属插件已停用（亮）](assets/ux-c6-live-card-draft-disabled-light.png)
![S-APP-19d 所属插件已停用（暗）](assets/ux-c6-live-card-draft-disabled-dark.png)
![S-APP-19c 界面未能加载 390px（亮）](assets/ux-c6-live-card-draft-failed-narrow-light.png)
![S-APP-19d 所属插件已停用 390px（暗）](assets/ux-c6-live-card-draft-disabled-narrow-dark.png)

- **载入中**：组的位置上一组三条静态占位条，高度取该组上次高度（首次 96px）；无旋转图标、无扫光；读屏经 `role=status`
  读到「正在载入「<界面标题>」」。就绪后高度沿下沿生长 200ms、内容淡入，减少动态效果下即时切换（与 S-APP-06b 同）。
- **未能加载**：一行低对比说明「「<界面标题>」未能加载，以下为简要信息。其余内容不受影响。」+「重新加载」（取新的界面会话与
  端口），其下按简要卡画这一组的每一个实例——信息不丢，只是版式退回通用卡。
- **所属插件已停用 / 不在目录**：同一位置一行「「<界面标题>」所属插件已停用，以下为简要信息。」+「前往「插件」页」，其下简要卡；
  不执行插件代码、不提供「重新启用」。
- 窄窗口（≤760px）说明行折行、动作落到文字下方；长文本由简要卡自身的省略与换行规则处理。
- 键盘：说明行动作可聚焦；组内 iframe 获焦时按键归插件；「重新加载」后焦点不跳。

**执行导轨（待裁决，见下）**。现状的执行导轨不是成员帧画的：外部运行时（External Agent）按对话交付，把成员的执行帧落进团长
的对话流（落盘），App 再按 External 任务表的「这一轮属于哪位成员」把那一段从顶层摘下来、塞进成员卡（`member-turns.ts`，跨 owner
联查）。迁进 Team 的隔离界面后，界面拿不到那一段：数据属于 External、画法是 App 的转录渲染器。可选：

| 选项                         | 做法                                                                                                                                                                                                                                                                  | 外观                                                                                                                  | 代价                                                                                         |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| B1                           | G7 成员运行时槽增一路结构化活动回传（`onProgress` 之外），External 把成员执行的消息 / 工具调用交给 Team，Team 在自己的界面里画导轨；同时 External 对这类任务的对话交付帧加一个「由 (Team, key) 的卡承载」的自愿标记，App 据此不在顶层重复画（被隐藏方自愿声明，安全） | 导轨回到卡内；工具行由 Team 自画，与 App 工具卡**近似、非逐像素**（除非把 App 的工具行渲染器下沉到 `@topos/ui` 共用） | 大：动 External 的成员任务执行链（C8-4 正在改同一插件）、新增一条跨 owner 的「承载」标记规则 |
| B2（推荐，作为本片落地形态） | 不做跨 owner 联查：成员卡（实时卡实例）画身份 / 领的活 / 原因 / 结论 / 流光 / 成组，执行段留在顶层由 App 照常画——即现状**重开会话时**的形态（D14）                                                                                                                    | 本机执行的成员：导轨从卡内移到组后的顶层段（见下图）；内置 / 远程成员无导轨，与现状逐像素同                           | 小；零新增跨 owner 规则；B1 可在 C8-4 里增量做，B2 的实现全部保留                            |

![S-APP-19e 选项 B2：执行段留在顶层（亮）](assets/ux-c6-member-cards-trail-top-light.png)

推荐 B2 先落地、B1 并入 C8-4：成员执行这条链的数据归 External，只有 C8 能让它带上 Team 可消费的关联（诊断 §9 已写明
「C6-6 必须在 C8 的成员执行 correlation 落地后」）；B2 下用户在一屏里仍然只看到一份执行流，不丢信息。**本条与用户裁决
「执行导轨保留」不一致，须用户确认。**

#### S-APP-20 团队活动分区 → Team 的会话检视分区

目标外观 = 现状（主体照搬 `TeamActivityPanel` 一族，分区外框、标题行、加载 / 失败 / 停用态由 §23.7 S-APP-06 定义，不另画）：

![S-APP-20 现状 / 目标（亮）](assets/ux-c6-team-section-baseline-light.png)
![S-APP-20 现状 / 目标（暗）](assets/ux-c6-team-section-baseline-dark.png)
![S-APP-20 现状 / 目标 390px（亮）](assets/ux-c6-team-section-baseline-narrow-light.png)
![S-APP-20 现状 / 目标 390px（暗）](assets/ux-c6-team-section-baseline-narrow-dark.png)

- Team 声明 `conversation-inspector` 分区（`order: 300`、`visibleWhen: when-active`，标题「团队」），计数 = 名册人数，由界面上报；
  会话召唤到 Team 呈现得了的一组时才报 `active`。数据（名册、成员状态、工作项、黑板未读）由 Team 侧物化、经本插件 control 读取；
  界面随转录推进刷新（与轨迹页同一模式：平台的 `conversation.current` 带 `pulse`，另增**当前召唤** `summon: { provider, id }`）。
- **「有团队时任务行交给团队分区」的互斥**（§23.7 未决 3，归 C6）：平台新增一条通用规则——检视分区经 `surface.report` 报
  `absorbsActivity: true` 且当前可见时，App 自带的「任务」分区隐去**该分区 owner 及其依赖插件**的活动行（依赖方向取平台已知的
  插件依赖图，与 §23.9 去重「只留依赖方」同一张图）；与它无依赖关系的插件的行照常显示（安全约束：插件不能借这一格藏别人的行）。
  后台进程一节不受影响。
- 活动面板里过渡期的成员行（`active-dock-legacy.ts`）改由成员卡帧上随附的活动摘要驱动（`correlation.key` = 工作项标识，按
  §23.9 依赖方去重，与 Work 的工作项行只留 Team 那一行）。

#### S-APP-21 启动台 / 输入区的团队入口

目标外观 = 现状。`/` 的「团队」分区与「Agent 小队」分区列的是同一批条目，今天靠去重只出一行（下两图即删除后的外观）；
`@` 列表的「当前小队成员」一节改由插件贡献后逐像素不变：

![S-APP-21 `/`：现状 / 目标（亮）](assets/ux-c6-composer-slash-baseline-light.png)
![S-APP-21 `/`：现状 / 目标（暗）](assets/ux-c6-composer-slash-baseline-dark.png)
![S-APP-21 `@`：现状 / 目标（亮）](assets/ux-c6-composer-at-baseline-light.png)
![S-APP-21 `@`：现状 / 目标（暗）](assets/ux-c6-composer-at-baseline-dark.png)
![S-APP-21 `@`：现状 / 目标 390px（亮）](assets/ux-c6-composer-at-baseline-narrow-light.png)
![S-APP-21 `@`：现状 / 目标 390px（暗）](assets/ux-c6-composer-at-baseline-narrow-dark.png)

**`@` 候选提供者（平台，领域中性）**：manifest `declares.mentionSources: [{ id, title, hint?, list }]`（`title` ≤24 字，是 `@` 列表里
这一节的标题；`hint` ≤12 字，有候选时嵌进输入框占位句「@ 引用<hint>或文件」；`list` 必须是本插件已声明的 control）。App 在 `@`
列表打开或针变化时，对每个**运行中**插件的每份来源调 `list({ workspaceId, sessionId, summon?, query, limit })`，条目
`{ id, label, detail?, avatar?, seed?, product? }`，选中插入 Agent 提及（与现状同一种 mention）。规则：条目归属一律由平台按
被调的来源标注；过期答复（会话、召唤或针已变）丢弃；节按 (owner, id) 排序、排在文件两节之前（现状位置）；与 C3c 的文件
来源并存、互不读对方。**插件停用时**，平台在模型里保留「这份来源所属插件已停用」的事实（标题列表），C8-6 据此在列表底部
画一行通用提示——本片不画。

未决问题（实现前需裁决）：S-APP-19 执行导轨 B1 / B2（上表，推荐 B2 先落地）。

#### 实现记录（2026-10-09，分支 `feat/plugin-hardcut-team-app`）

**平台原语**（领域无关）：实时卡实例 `display.instance`（§12.2 补）；`surface.report.absorbsActivity`；
`conversation.reveal { key }`（键 ≤ 128，只认本插件的卡）；`catalog.read { kind: 'avatar', id, path }`（路径 ≤ 512，
经 `summon.avatar` 取召唤目录里一位的头像）；`declares.mentionSources [{ id, title ≤ 24, hint? ≤ 12, list }]`
（通用 `@` 候选提供者，经本插件已声明的 control 列举，App 按 owner 显式调用，撤销即落空）；身份章 `avatar.iconSeed`
（色调按 `seed`、图标按 `iconSeed`，`@topos/ui` 的 `seededIdentityOf`；补它是为了不让同专家的两位成员在活动面板上撞色）。

**Team**：成员四帧经 `withMemberCards` 折成整卡快照（`member-card-store`，折叠规则自 App `transcript-member` 迁入），
随帧发一张键控卡（键 = 成员 + 工作项、`correlation.key` = 工作项、`activity.waitingLabel`「等待成员」、实例
`member-cards` / 组键 `members`）；名册 + 黑板（`surface-cards`）、团队活动分区（`surface-activity`，
`conversation-inspector` order 300 when-active）两块界面；取数 control `team.cards.board` / `team.activity.read`
（工作项树直接读 Work 的存储，`involvedWorkTreeOf` 自 App 迁入）；`team.mentions.list` 供 `@` 候选（来源 id `squad-roster`）。

**App**：成员行、TeamBoard、看板读取、团队活动面板、工作项树、过渡期活动行、启动台团队目录槽与 `/` 的团队分区删除；
活动面板只剩通用行（依赖方去重）；`ExternalExecutionLookup.member` 改为不透明 `label`；不再依赖 `@topos/plugin-team`。

**执行导轨（待确认）**：用户裁决要求导轨保留在成员卡里，但外部运行时的过程段是 External 的会话投递段，画在 App 转录里，
Team 的 iframe 拿不到。本片按 **B2 过渡**落地：导轨留在转录顶层（D14 形态，段头带成员标签与目录），成员卡只有身份、
指令、结论与原因；**B1**（External 经 G7 成员运行时槽把结构化过程流交给 Team、Team 在卡内自画）归 C8-4，需用户确认。
截图对照里成员卡内不再有导轨，这是唯一一处与初稿不等价的地方。

**对照截图**（`PHASE=impl`，28 张 `*-impl.png`，亮 / 暗 / 窄）：成员卡与团队分区由 Team 自己的预览页
（`vite.preview.config.ts` + `test/surface-preview`，快照由真实折叠出口算出）截实现真身；平台三态由
`gallery/live-card-impl.html`（真 `LiveInstanceGroup`）截；输入区由 `app.html?group=1` 截。除导轨外逐项等价：
卡头身份章 / 标签 / 状态 / 目录、正文 markdown、失败原因块、成组外观；团队分区抬头、统计、主理人卡、分段进度、名册、
依赖图与详情；三态说明行与通用卡；`/` 只剩召唤项、`@` 的「当前小队成员」一节。

**Wire**：`test/host/team-member-cards-wire.test.ts`（真实出口 → 宿主出口编码 → App 转录同键一张、带实例；CLI 每帧一行、
不打载荷；真 Host `plugin.list` 投影两块界面、`plugin.call` 调得到两个 control——这条 Wire 打红过一次：两个 control
声明了却没接分发）；`test/host/team-mention-source-wire.test.ts`。

**变异**（均逐字节还原）：`@` 提供者放过别家召唤 Team 红 1；实例身份不含 owner（跨 owner 替换）App 红 1；同键不替换
App 红 1；成组不分 owner App 红 1；端口不按 owner 取界面 App 红 1；活动面板去重方向反转 App 红 4；让位判据放宽为
「报了即让」App 红 1（补用例前 0 红，已补）；让位只认依赖不认自身 App 红 1；control 不分发 验收红 1。

**三行关闭判据重验**：Team——五平台包包名 0/0/0/0/0、领域字节门禁零命中；删 {team, 验收包} 后全仓 build 与平台五包
typecheck 零错误（随后恢复，`--frozen-lockfile --offline` 复装）；空 catalog 与 Team 全量通过 → **关闭**。Subagent——删
{subagent, team, workflow, 验收包} 后同样零错误 → **关闭**。Work——App 只剩外部 Agent 那一处 `@topos/plugin-work/wire`
窄入口（6 行，C8）→ **待迁出**。台账 23 关闭 / 3 待迁出。

**验证**：core 3308、Team 954（另真浏览器 4）、App 3380 + 真浏览器 131、Host 1190、CLI 1029、`@topos/ui` 104 通过；
~~验收包全量 763/766，余下 3 条中 2 条单独重跑通过（负载超时），1 条是 Work 过渡允许表的过期项（已缩表）~~——**更正**：当时
`platform-plugin-ownership` 门禁在本分支上是红的（Team / Subagent 两行改「关闭」后，平台十包里仍有 15 种已关闭 owner 标识、
74 处残留），上一版记录漏报。收尾处理见下一段。

**已关闭 owner 标识残留的收尾**（合入集成分支后，2026-10-09）：

- 命名撞车（owner 一侧改名，不动平台）：Team 的 `@` 候选来源 id `members` 与平台通用集合名同形（28 处）→ 改 `squad-roster`；
  Team 的四个档案 control `agent.list/save/remove/remote.probe` 是 External 自己的 `external-agent.list/remove` 的子串（11 处）
  → 改 `team.agents.list/save/remove/probe`（只有 Team 自己的界面调用）。
- 平台注释与文档点名 Team 的工具 / 包 / control（core 的 `expert_create` 4 处、Host `summon-log` 的 `team_start`、App 两处
  control 名、`@topos/ui` 三处包名、App `DESIGN.md`）→ 改成中性说法，不改行为。
- 平台用例拿真 owner 标识当夹具（runtime 的 `teamLeader` / `teamAdmin` 与 `@fixture/team`、contract 的 `expert-dispatch`、
  App 的 `agent-collaboration` 路由、`@topos/ui` 的五个团队工具名、两处 `avatars/team.png`）→ 改成合成标识。
- `@topos/ui` 的 `ASSIGNEE_LABELS` / `assigneeLabelOf` / `assigneeToneOf`（认 `topos.team.member`）全仓零消费者（Work 用自己的
  表）→ 删除，连同两条只测它们的用例。
- 豁免 7 条（精确到文件 + 词 `team`）：`expertType: team` 是第三方专家包资产格式，与 `team-platform-domain-bytes` 的
  `ASSET_FORMAT_ALLOWLIST` 逐文件一致（core `expert/package.ts` 与 6 份用例）。扫描面与词表都没有放宽。

收尾后的验证：`platform-plugin-ownership` 12/12；验收包全量 785/785；core 3308、Team 964（另真浏览器 4）、App 3380 + 真浏览器
131、Host 1176、CLI 1029、`@topos/ui` 101、runtime 328、contract 157 通过；`pnpm test:tools` 241 通过。

### 23.23 C8-6 行为与非界面部分落地记录（2026-10-10）

分支 `feat/plugin-hardcut-external-agent-behavior`。界面迁移（App 与 External 的 surface）由并行的 C8-6 App 片承担。

- **绑定即写归属**（§23.15 S-APP-12）：Host `session.create` 的固定执行引擎绑定先写 `topos.session.holder` 再落绑定；
  归属插件缺席的拒收（`SESSION_HOLDER_UNAVAILABLE`）在 `details.pluginId` 带归属插件标识，界面据它按插件目录拼三段式。
  命令行的插件命令本就在每一轮开跑前记归属，绑定与首轮在同一次调用里，不另改。
- **归属会话召唤 fail-closed**（更正 §23.21 偏差 ①）：日志里有归属事实的会话，`summon.select` 一律拒
  `SUMMON_SESSION_HELD`（`details.pluginId`），取消召唤放行。
- **召唤提供方停用时平台统一取消召唤**（关 §23.21 偏差 ②）。新原语（领域中性）：
  - node-api `PluginSummonTransitionContext.commit(options?: PluginSummonCommitOptions)`，`{ delegates?: string[] }`——
    改选后那一位的提供方登记代管方（会话交给了谁接管）；
  - node-api `PluginSessionInputContribution.release?({ session, reason: 'summon-cancelled' })`——平台收回代管方；
  - runtime `transitionPluginSummon(…, commit: ({ delegates }) => …)` 校验代管方（在运行、实现 `release`、≤8、只认后一位
    提供方交的），`releasePluginSessionInput(registry, pluginId, context, enabled)` 只交给指名的插件；
  - Host 召唤状态文档 `summon.json` 增 `delegates`；`summon-release.ts`：判据只有一个——**提供方此刻不在运行**（runtime
    `pluginSummonProviderRunning`，与召唤、装配判「提供方不在运行」同一个函数：停用、撤销、排空、加载失败、降级到不可用一律
    算）。三个触发点：提供方那一代排空时扫内存会话；宿主启动、启用集合兑现后在后台扫盘上各工作区的会话（加载失败不会排空）；
    每一次提交认领前对这一条再判（锁外先判，有事才进改选锁）。取消 = 收回代管方 → 写「不带」→ 留痕。排空处理器只排扫描、
    不阻塞、不报错（处理器失败会让那一代落成 `disabled-with-leaks`）。**宿主正常收场不算**：收场第一步
    `closePluginBackgroundServices` 先停监听，进程退出时的排空不取消召唤（区分进程退出与插件失败）。
  - Team 接管的那一个登记为代管方；External `release` 只解召唤来的绑定并掐在飞任务，固定引擎绑定不动。
- **执行导轨 B1**（取代 §23.22 的 B2 过渡，与用户裁决「成员卡外观不变」一致）：G7 `MemberRuntimeTask.onActivity`，
  运行时把成员执行的中性过程条目（`text` 段落 / `tool` 工具帧原样 / `status` 状态，各带 `correlationKey`）只交回派活那一次
  调用；External 按成员任务独有的会话标识登记出口。Team 只收归并键对得上的条目，经进程内帧交给成员卡那一层折成 `trail`，原始
  条目帧不往下传；成员卡恢复导轨（跑着时导轨在场不另摆进度正文、贴底跟随、流光照旧）。
  - **同一份内容同一时刻只出现一次**：core `agent-events` 判定增 `transcript: false`（只认 `false`）——这段帧由别处承载、只留作
    记录供写入方回读，重放不展开进转录（终端同）；node-api `present()` 增同名选项，Host 落盘时封存这一格且不推给在线客户端
    （与 `delivery: 'live'` 同用即拒）。External 成员任务的过程帧一律用它：判据封存在会话事实上，**刷新重连与重开会话同一个
    答案**——运行中成员的执行过程只在它的实时卡里出现。
  - **收尾时封存历史卡**（照 C5 子代理历史卡的先例）：成员收尾（完成 / 失败 / 被叫停；同一拍里的终态与报告只封一次）
    时，Team 往团长会话日志追加 `plugin.<team>.member-history`，写入时封存一张描述符卡：抬头与实时卡同一套、**同键**、
    卡级 `status`、不带实例与活动摘要；正文为失败原因（callout）、执行导轨（core 正文块第七种 `steps`：段落 / 工具帧原样 /
    状态句，≤50 步，`omitted` 记截掉的更早步数，含实时阶段因上限丢掉的）、结论（>4000 字截断并注明见团队黑板）。回放时
    平台按 (owner, key) 让它替换同键的实时卡：收尾后刷新（宿主内存帧 + 回放）与重开会话都只有一张；只读封存字节，Team
    撤销后照样还原，不登记在线投影器。历史卡由 App 的通用描述符卡画，`steps` 块由 `@topos/ui` 的 `ProcessSteps` 画——
    与实时导轨同一个组件（工具与思考是转录同一张 `ProcessCard`）。
  - **外观等价**：工具行与思考行用转录里同一张过程卡——`ProcessShell` / `ProcessCard` / `process-card.module.css` /
    `tool-input` / `tool-output` 迁入 `@topos/ui`（App 原路径留转出），新增 `@topos/ui` 的 `tool-row`：一行工具调用由帧折出的纯
    函数，App 转录与成员卡共用；`ProcessCard` 读结构化的 `ProcessRowView`。段落用与转录同一种正文容器（`data-md` + `MarkdownBody`）。
    状态句（外部运行时的提示）由 `ProcessSteps` 画一行说明（迁移前是 App 的提示行，未进 `@topos/ui`）。
  - 折法共享带出的一处更正：省略字数不再把已截正文里的省略记号算进去（此前流式续写每到一片多算 3 个字符，同一段输出分片到达
    与一次到达报出的字数不同）。`tool-row` 认压缩过的进度帧自报的 `omitted`。
  - Team 节点侧不引 `@topos/ui`（不在本插件运行时依赖里），只做**不改变折出结果**的压缩（`member-tool-frames.ts`）：入参字符串
    截到 2000（折法只取入参正文前 2000 字、摘要第一行与留存入参前 200 字）、进度并成头尾各 1000 字 + `omitted`、pending 只留最后
    一帧；界面按 `tool-row` 折成行。用例逐字比对压缩前后折出的行（几千帧、单帧 5 万字两档）。
  - **实现对照**（`assets/render-c8-member-trail.mjs` 截 Team 的成员卡实现真身；`assets/compare-c8-member-trail.py` 与 C6 S-APP-19
    现状基线 `ux-c6-member-cards-baseline-*.png` 的每一张卡的导轨逐行比对，24px 一行、±3px 内对齐；字体平滑取基线那页的浏览器
    缺省）：

    | 档                    | 导轨像素 | 差 >16 的像素 | 差 >64 的像素 | 来源                                                                 |
    | --------------------- | -------- | ------------- | ------------- | -------------------------------------------------------------------- |
    | 亮 · 1280（卡宽 880） | 101,626  | 403（0.40%）  | 234           | 全部落在含行内代码 `inheritLayout` 的那一行（含与下一行交界 1 像素） |
    | 暗 · 1280             | 101,626  | 403（0.40%）  | 238           | 同上                                                                 |
    | 亮 · 390（卡宽 242）  | 46,440   | 403（0.87%）  | 234           | 同上                                                                 |
    | 暗 · 390              | 46,440   | 403（0.87%）  | 238           | 同上                                                                 |

    其余 7（宽屏 4）行逐像素为 0。那一行的差异是等宽字形的亚像素起点不同（同一字形、整体横移不足 1 像素引起的抗锯齿抖动，
    见放大对照）。卡片导轨以外的差异（抬头运行环境一格、头像）是 C6 第二阶段已记录的既有差异，与本片无关。

    ![B1 导轨实现（亮）](assets/ux-c8-member-trail-impl-light.png)
    ![B1 导轨实现（暗）](assets/ux-c8-member-trail-impl-dark.png)
    ![B1 导轨实现 390px（亮）](assets/ux-c8-member-trail-impl-narrow-light.png)
    ![B1 导轨实现 390px（暗）](assets/ux-c8-member-trail-impl-narrow-dark.png)

  - **历史卡对照**（`assets/render-c8-member-history.mjs` 截 App 离线夹具 `gallery/member-history-impl.html`，真 `TranscriptPane`；
    `assets/compare-c8-member-history.py` 把步骤块逐行与同一份现状基线的导轨比原像素）。历史卡声明 `surface: 'card'`（core 描述符
    闭集新增，只认 `card`）：平台照描述符画卡时套与插件实时卡同一套卡面表面（卡面底色、一圈边、卡片圆角、内边距），
    `ProcessShell` 的 `flush` 让正文贴卡面内边距、竖线由步骤块自己画——同一张成员卡运行中与收尾后同一套表面：

    | 档        | 导轨像素 | 差 >16       | 差 >64 | 说明                                                   |
    | --------- | -------- | ------------ | ------ | ------------------------------------------------------ |
    | 亮 · 1280 | 101,626  | 402（0.40%） | 234    | 全在含行内代码的那一行（亚像素起点），其余行逐像素为 0 |
    | 暗 · 1280 | 101,626  | 402（0.40%） | 238    | 同上                                                   |
    | 亮 · 390  | 46,440   | 403（0.87%） | 234    | 同上（另 1 像素在与下一行交界）                        |
    | 暗 · 390  | 46,440   | 403（0.87%） | 238    | 同上                                                   |

    与实时卡导轨的对照数字（上一张表）逐档相同。抬头仍是平台通用描述符卡的抬头（与子代理历史卡同一种）。

    ![历史卡回放（亮）](assets/ux-c8-member-history-impl-light.png)
    ![历史卡回放（暗）](assets/ux-c8-member-history-impl-dark.png)
    ![历史卡回放 390px（亮）](assets/ux-c8-member-history-impl-narrow-light.png)
    ![历史卡回放 390px（暗）](assets/ux-c8-member-history-impl-narrow-dark.png)

- **宿主重启后的队列快照**（S-APP-14 的另一半，合入 C8-6 App 迁移后补）：平台在归属插件本代发布快照之前把它占着的会话的排队条
  画成「正在恢复」占位；External 此前只在任务状态变化时发布，一条安静的固定引擎会话会一直停在占位上。
  - **Host（领域中性）**：会话控制端口的 `publishQueue` 在**没有认领**这条会话时也收——只给可能的归属者用：快照按（会话, 发布者）
    分开记，读时只认会话日志里归属事实上的那一位（别的插件报的覆盖不了、也不作数）；归属已知是别的插件、或此刻有别的插件认领
    着，一律拒（`PLUGIN_SESSION_NOT_OWNED`）。认领后的快照照旧优先，认领者发布时清掉自己那份无认领快照。
  - **External**：用户作用域打开、运行时恢复完之后，逐条读固定执行引擎的绑定（召唤来的绑定不写归属，不在此列），按绑定任务的
    排队报一份快照——**空队列也报**；任务记录读不出照报空队列，不让界面停在占位上。
  - 变异（均逐字节还原）：External 激活不报 验收红 1；Host 拒收归属者的快照 验收红 1；读时不按归属者取（别的插件覆盖）Host 红 2。
    全量验证曾暴露「别的插件认领着时仍放行无认领快照」与既有用例冲突，已收紧。
- **Work 过渡入口**：App `features/external-agent/data/port.ts` 用 `WORK_DELTA_EVENT` 判「外部任务列表该重读了」，是 App 界面
  数据代码，交 C8-6 App 片随 `features/external-agent/**` 迁出时改订 External 已有的 `external-agent.monitor.changed` 主题；
  不源于 External / Host 的数据形状，本片不改。

### 23.24 硬切 C8-7 External 收口落地记录（2026-10-10）

分支 `feat/plugin-hardcut-external-agent-facade`。目标：台账 `@topos/plugin-external-agent` 行关闭。

- **偏差（相对诊断 §8「owner 只用 standalone 分支」）**：standalone 分支按轮次在 `ensureRuntime(run)` 里起运行时，拿不到
  用户作用域里才有的会话输入认领、呈现端口与重启恢复（宿主启动时没有任何一轮在跑）。诊断写于 U18/U19/U20 之前，那时宿主门面
  只是 I/O 窄端口；现在 owner 的长生命周期运行时必须在 `openUser` 里起。所以不是删掉宿主一半，而是把它**换成一个不认识任何
  插件的通用能力**：
  - node-api `PLUGIN_USER_RUNTIME_CAPABILITY = 'user.runtime'`，`PluginUserRuntimeAccess.open(): PluginUserRuntime`——存储与布局
    （`ProcessContext`）、本进程 `lifecycleId` / `pid`、裁剪后的环境、`openWorkspace`、`createSession(workspaceId)`（与界面新建
    同一条路）、`audit(event)`、可选 `launch`（嵌入方注入的监督器只交启动权）。**`open()` 受用户作用域守卫、返回值不再逐次复验**：
    平台能力的属性访问是逐次复验 epoch 的代理，而插件在自己的 `quiesce` 里还要把在途任务落盘（实测：直接交属性时，收场
    `interruptOwnedTasks` 读文档即 `ScopeExpiredError`）。这与被删的 `ExternalRuntimePlatformPort.open()` 同一语义。
  - Host `plugin-user-runtime.ts` 实现它；`plugin-data-scopes.ts` 只交这一个能力，不再收插件发布的门面。
  - owner `node/user-runtime-options.ts` 自己拼宿主 I/O：工作项帧经 U18 `present(…, { delivery: 'live' })` 只推不记（排空后
    当场拒的那一拍静默丢弃），注入的启动口包成本作用域进程表（关闭即停子进程，原 `legacy-external-process-scope.ts` 的语义），
    审计载荷仍由 owner 的 `externalAuditEvent` 生成。
- **固定引擎会话绑定迁入 owner**：`node/session-bind.ts`（档案与目录核验、已有原生会话拒、先写归属、再落绑定、再留
  `plugin.<external>.binding` 留痕），新 owner 控制方法 `external-agent.session.bind` 取代宿主 `session.create.engine`
  （宿主建会话不再认这个参数，验收断言旧参数一个字节都不落成绑定）。委派工具的子会话经 owner 会话工厂：宿主 `createSession`
  新建 → owner 绑定（原经宿主私有配置口袋 `extensions['topos.external-agent']`，该口袋删除）。
- **删除**：Host `external-agent-runtime.ts` / `external-agent-wiring.ts` / `external-agent-rpc.ts` / `legacy-external-session.ts` /
  `legacy-external-process-scope.ts`，`HostSession.engine` / `hasExternalTasks`，`session-list` 的旧装饰；Host、CLI 的生产依赖、
  vitest 别名与依赖审计白名单；owner `ExternalRuntimePlatformPort`、`EXTERNAL_RUNTIME_PLATFORM_CAPABILITY`、`ExternalAgentHostRunPort`。
  owner `node/supervisor.ts` 的重导出**保留**（它补的是本插件自己的命令发现，验收用例大量用它造假进程，不是平台残留）。
- **测试归属**：Host 的 `external-agent-rpc` / `external-session-validation` 删除（行为由 owner `session-bind.test.ts` 接）；
  Host 与 CLI 里点 External 名的门禁（收场专名、工作项存储租用、CLI 静态命令与 standalone 调用）迁入验收包；共享 UI 的
  External 工具身份用例与既有中性用例重复，删除；契约用例的示例插件标识中性化；App 品牌图许可文件改中性文件名
  `agent-product-icons.txt`，只留 App 经 `@topos/ui` 仍分发的 Claude / OpenAI / Gemini 三家；本插件界面内嵌的四家（含 Antigravity）
  另带一份 `licenses/agent-product-icons.txt` 随插件包分发（列入 `package.json#files`，README 注明来源），desktop 铺包后的
  plugin-catalog 里已核对在场，验收 `desktop-plugin-catalog-staging` 钉住「声明分发且源包确有的每一项都铺进 catalog」。验收包约二十份 External 用例不再经宿主门面，改经
  `fixtures/external-owner.ts`：owner 控制方法（任务、详情、日志、绑定）、通用会话上下文、Work 自己的存储与通用 BlobStore。
- **门禁**：验收新增 `external-agent-platform-domain-bytes`——平台五包整树（源码、用例、脚本、包与构建配置、Rust 壳）加轨迹
  插件源码零领域字节，扫描器与 App 门禁共用（`fixtures/external-domain-scan.ts`），按 git 忽略口径排除铺包产物；豁免只有两份
  「退役叫法」门禁里那个词，且要求豁免仍在用。台账行关闭后 `platform-plugin-ownership` 的「已关闭 owner 稳定标识」扫描随之
  覆盖 External 的 manifest 标识（五平台 + 四公共 API + 共享 UI）。
- **委派子会话绑定失败即撤回**（合入前修复）：通用能力的 `createSession(workspaceId, { prepare })`——`prepare` 在会话进列表、
  通知客户端之前跑，失败整条撤回（内存表、列表、会话锁、插件会话作用域，一帧不广播）；owner 会话工厂把绑定放进 `prepare`。
  绑定本身改成「核验全在写之前 → 落绑定文档 → 归属与绑定留痕一次追加；追加失败撤掉绑定文档」，日志不留半截。残余窗口：进程
  恰在落绑定文档与追加日志之间退出时，绑定文档在、日志无归属（下一次绑定照常补写）。变异：宿主吞掉准备失败 Host 红 1 / 验收红 1；
  工厂先建后绑 owner 红 1；追加失败不撤绑定 owner 红 1。
  固定引擎会话目前只有召唤接管、命令行 `topos external-agent run` 与 owner 控制方法三个入口（App 的新建入口 C8-6 已按用户裁决删除）。

### 23.25 Work 已关闭 owner 标识残留收尾（2026-10-10）

做法与 §23.22 末尾 C6 收尾相同：临时把台账 Work 行改「关闭」，`platform-plugin-ownership` 报出平台十包 8 种标识、161 处残留，逐条分类：

- **命名撞车（owner 一侧改名，不动平台）**：Work 的提示词节 id `approval` 与平台自己的审批协议同形（`kind: 'approval'`、
  `modeSource: 'approval'`、审批存储 / 审计 / CLI 请求视图等，97 处，没有一处是 Work）→ 改 `work-approval`。文件名
  `51-approval.md`、order、`when` 与正文不变；该节不在 `OVERRIDABLE_SECTION_ORDERS` 里，id 不是任何用户可写配置的键。
- **平台用例拿真 Work 标识当夹具**→ 合成标识：App 转录用例与 gallery 的 `work_*` 改 `tasklist_*`；`@topos/ui` 两份身份用例改
  合成工具名，其中 `work-tool-identity.test.ts` 与已有的合成版 `plugin-tool-identity.test.ts` 逐字重复，删除；runtime 两份目录 / 候选
  用例的 `@topos/plugin-work`（含 `.executors` 槽）改 `@fixture/plugin-tracker`（名字排在 `notes` 之后，保住原有的排序前提）；core 与
  Host 逃生舱用例的 `topos.work.*` 改 `topos.notes.*`；插件页夹具的能力键 `work` 改 `checklist`。
- **平台注释点名 Work**（core、Host、App、`@topos/ui`）→ 中性说法；core README 的 `work/*.jsonl` 一行删除
  （`<plugin-data>/` 已覆盖）。不改行为。
- **普通英文词 `work` 与 Work 能力键同形**：能改名的一律改名而不豁免——用例里的示例路径（`C:\work`、`D:\work`、`~/work` 等）改
  `proj` / `projects` / `code`，core `settleWithin` 的形参改 `task`，runtime 注册表的局部变量改 `settled`；core workspace 布局用例删掉
  一条被紧随其后的精确 `toEqual` 覆盖的冗余 `not.toHaveProperty('work')`。
- **豁免 1 条**（文件 + 词精确）：core `test/loop/scope.test.ts` 的 `work`——那是循环层「五项能力一次都不出现」跳闸自己的禁词表
  （`work[-_ ]?item`），正文还解释为何避开裸 `work`；改成门禁认不出的拼法才是藏匿。扫描面与词表都没有放宽。

**关闭判据**：Work 行改「关闭」时门禁 12/12；平台十包 Work 包名零命中（C/H/A/L/D 0/0/0/0/0）；空 catalog 删包终验通过；owner 用例
通过。**删包终验未过**：`verify-plugin-removal @topos/plugin-work --closure` 在 plan 一步失败——External 以 `required: true` 依赖
Work，必须随删，而 Host / CLI 仍以生产依赖 External（运行时门面，C8-7 在删）。因此本片**不**把 Work 行改「关闭」，台账仍为
23 关闭 / 3 待迁出；C8-7 合入后只需重跑删包终验。

### 23.26 D1 surface 通用化落地记录（2026-10-10）

D1 横切收尾里与插件界面 / 插件调用面相关的四件，均为平台通用机制，命名不含任何插件领域词。

- **surface 会话表签发前清理过期项**：`host/src/plugin-surface.ts` 的会话表从前只在**被访问时**删过期项，签发后再没人
  访问的会话（界面关闭、iframe 从未加载）一直留着。现在每次签发前顺手清一遍，表的规模以「最近一个会话有效期（5 分钟）
  内签发过的会话数」为界；不另起定时器（宿主没有为它新增生命周期的必要，签发是唯一让表变大的动作）。
- **「仅限插件间调用」的 control 档**：清单新增 `declares.peerOnlyControls`（`controls` 的子集、不得重复；也不得包含文件来源 /
  `@` 候选来源点名的方法——那些由 App 经 `plugin.call` 调用，标上就永远调不通，解析期即拒绝）。Host `plugin.call` 对这类
  方法一律返回 `PLUGIN_CONTROL_PEER_ONLY`（带不带界面会话都一样），插件间调用走 `invokePeerControl`、不经过这道判据，照常。
  Artifact 把 `library.publish-file` / `library.restore-versions` / `library.fetch-reference` 标为仅限插件间调用（唯一生产调用方是
  External 经 `peers.call`）。CLI 没有 `plugin.call` 这一入口，不涉及。
- **插件界面浮层认领 Esc 下沉为通用组件**：Memory 自带的 `OwnedPopconfirm` 下沉到插件界面共用的组件出口
  `@topos/ui/shared/ui/OwnedPopconfirm.js`（不放 `@topos/plugin-ui-api`：那个包是不带 React 的浏览器桥，界面组件历来经
  `@topos/ui` 出），拆成 hook `useOwnedEscape(open, onEscape, anchor)` 与确认气泡 `OwnedPopconfirm`（可受控、可不受控）。打开期间在
  `window` 捕获阶段认领 Esc（`preventDefault` + `stopPropagation`，即 ui-api 转发 `surface.dismiss` 的判据），只收起这一层，焦点
  回到触发按钮；再按一次才轮到外层。改用方：Memory 删除确认、技能删除确认、远程通道的三处确认气泡、MCP 服务卡「更多」弹出层。
  未改：各插件的 `Dropdown` 菜单（antd 菜单自己处理键盘导航，另行核实后再定），External Agent 的弹出层（本片避开该包）。
  不改变可见外观，只改变一次 Esc 关掉几层，无需 UX 初稿。
- **全部 surface 槽统一加载时限**：App 新增平台常量 `SURFACE_LOAD_TIMEOUT_MS = 10_000`（`app/routing/plugin-surface-load.ts`），
  由唯一的界面容器 `PluginSurfaceHost` 执行，因此 route、settings、transcript-card、composer-addon、conversation-overlay / panel、
  input-request、会话检视分区一律适用，无需逐槽接线。判据：从请求界面会话起算，到界面完成握手（`topos.surface.connect`）为止；
  会话请求一直不答复同样计入。超时即转入该槽**既有**的「未能加载」态（`data-surface-state="failed"`，经 `onFailure('timeout')`
  通知外层，外层自带失败态的照旧换成自己的），iframe 随之卸下，迟到的握手无处投递；先发生的「打开时出错」保留原因，不被超时覆盖。
  会话检视分区以「首次上报」为就绪（§23.7 裁定 1/2），握手了却一直不上报的分区另由 `InspectorSections` 以同一常量计时，断连冻结
  期间不计时。**取值理由**：界面资源经本机回环地址交付，正常冷启动在数百毫秒到两三秒之间；十秒留足慢机器与首次加载组件库的余量，
  又不至于让用户对着占位长时间干等；与 §23.7 初稿 S-APP-06c 已画出的「未在 10 秒内完成加载」一致。
  **可见行为对照**：不新造视觉——通用容器的失败卡与 S-APP-06c 分区失败卡都是既有实现，只是多了一条原因文字（通用容器
  「插件界面未在 10 秒内完成加载。请返回插件页检查状态后重试。」，分区「该分区的插件界面未在 10 秒内完成加载，其余分区不受影响。」，
  后者即初稿 S-APP-06c 板注规定的原因句，见 `assets/inspector-slots-v1.html`；失败卡版式即 `ux-inspector-slots-v1-failed-{light,dark}.png`），因此不另出 UX 初稿，以本条与 S-APP-06c 对照验收。

### 23.27 D1 能力块退役：启用唯一判据、管理面并入 `plugin.*`、内置插件卡不再显示包级标识（2026-10-10）

**非界面部分（已落地，`5120b6932`）**

- **唯一判据**：`@topos/plugin-runtime` 的 `resolvePluginEnablement({ manifests, environment, preferences?, loaded? })`。
  顺序为钉死 > 环境变量锁定（只对非钉死项）> 用户偏好 > 清单 `defaultEnabled`；运行期依赖（`capability.requires`）未开、缺失或成环即关，
  `blockedBy` 为插件 id；产出 `states`（依赖优先、同层按能力键）、`requested`（交激活控制器）、`runnable`（再限定已加载）。
  零插件成立。**行为变化**：保持钉死项优先（用户裁决 2026-10-11）——钉死项永远开启，环境变量只开关非钉死项，钉死项不报
  `lockedBy`，`plugin.set-enabled` 对钉死项按 `PLUGIN_PINNED` 拒绝；与桌面端此前行为一致。命令行此前不认钉死，部署方曾能以
  环境键关掉钉死插件，现在不能（如 `TOPOS_ARTIFACT=0` 不再关掉 Artifact）；命令行新增的运行期依赖级联保留。
- **依赖单一依据**（增量审查 2026-10-11）：运行期依赖 `capability.requires` 与必需依赖 `capability.dependencies[required]`
  取并集，排序、`blockedBy`、`requested` 同一个依据——此前 states 只看前者、`requested` 只看后者，钉死项的必需依赖被关后
  卡片仍显示已启用而运行集合里已没有它。两件都做：① 判据取并集，states 与 requested 永不分岔；② 「钉死项永远开启」延伸到
  它（传递）的必需依赖——`plugin.set-enabled` 拒绝停用这些依赖（`PLUGIN_REQUIRED_BY_PINNED`，判定为 runtime 的
  `pinnedDependentOf`）。部署方用环境变量关掉钉死项的依赖仍会如实显示钉死项被带着关（不再谎报已启用）。
  `plugin.set-enabled` 的 `enabled` 必须是布尔，否则 -32602，不当成关。
- **能力声明在目录装载期校验**：模型槽形状不合法、能力键或环境键与别的插件重复（冲突各方一并拒绝）的插件由 bundled
  loader 以 `PLUGIN_MANIFEST_INVALID` 拒绝，按既有失败态缺席；不再在读 `plugin.list` 时抛错拖垮整张表。
  冲突各方一并拒绝**含钉死项**：键唯一是发行清单的构建期契约，钉死项撞键属于发行事故，宁可缺席也不择一。
- **钉死项的必需依赖强制开启**（主会话裁定 2026-10-11，依据用户「钉死项永远开启」）：钉死项（传递）的必需依赖与钉死项
  同等处理——环境变量与旧偏好都关不掉，不报 `lockedBy`，行上带 `requiredBy`（依赖它的钉死插件 id）。由此「插件」页摘要、
  states、requested 三者一致。随仓目录里的实效：上下文插件钉死且必需依赖工作项，`TOPOS_WORK=0` 与旧偏好都关不掉工作项，
  依赖工作项的子代理、流程、团队随之照旧可用。命令行启动激活的裁决改为在整张候选表上求判据（运行时 `enabled` 回调多收
  全部候选清单），否则激活与运行装配会对同一插件给出不同答案。
- Host 删 `host-capabilities.ts`，运行装配、召唤、命令表、`capabilities.isEnabled`、后台服务刷新经 `enabled-plugin-set.ts`
  走同一判据；桌面端「缺省全开、拨掉才关」以「每个插件一条显式偏好」表达，落盘格式不变。CLI 的
  `cliPluginEnabled` / `enabledCliPluginIds` 走同一判据（新增运行期依赖级联），删除自带的 `capabilityEnabled`。
- **RPC 硬切**：`plugin.list` 每行加 `capability.key` 与 `enablement`（启用、自身档、生效时机、钉死 / 锁定 / 阻断、模型槽与
  「还差一件配置」）；新增 `plugin.set-enabled` / `plugin.set-model`（按插件 id，回整张表）；`capability.list/set/set-model`
  删除，返回未知方法，不留别名。App 首轮只问一次 `plugin.list`，目录与开关两张表出自同一份回答。

**界面部分：S-APP-29 内置插件卡名称下不再显示包级标识（UX 初稿 v1，2026-10-10，状态：初稿）**

现状：「插件」页「内置插件」一组的每张卡在名称下用等宽小字再摆一行 npm 包名（`@topos/plugin-…`）。这违反
`control/rules/user-facing-copy.md` 禁令一（不许把内部标识当名词抛给用户），也违反 `control/rules/ux-design-principles.md`「不许把内部
标识吐给用户」。原用例的理由是「用户要拿这个词去搜、去写配置」：搜索在本页不存在，写配置的那一处（环境变量）在
锁定说明里已经由卡片自己说出变量名，包名不是用户完成任何动作的必要信息。

目标：只删名称下那一行；名称（清单 `capability.title`，清单校验必填）、说明、状态徽标、原因段、模型摘要与开关不变，
卡片高度相应收短一行。`data-capability-package` 等机器属性保留（不上屏）。

![S-APP-29 现状 / 目标（亮）](assets/ux-d1-capability-card-v1-light.png)
![S-APP-29 现状 / 目标（暗）](assets/ux-d1-capability-card-v1-dark.png)
![S-APP-29 现状 / 目标 390px（亮）](assets/ux-d1-capability-card-v1-narrow-light.png)

设计源：`assets/render-d1-capability-card.mjs`（整壳预览 `gallery/app-preview.tsx` 真实组件截图，目标图只在 DOM 上删去那一行）。

交互约定：无新增交互；入口、开关、模型配置弹窗、钉死 / 锁定 / 依赖阻断 / 还差配置几种状态的呈现均与现状相同（图中逐一可见）。
验收映射：亮 / 暗、390px 窄窗口无横向溢出（渲染脚本自检）；键盘焦点顺序因少了一个非交互节点而不变；长名称照旧在标题行内省略。
不含规则判定不了的产品问题。

**S-APP-29 补充（2026-10-11，复审）：被必备插件依赖的插件卡复用既有锁定态**。不出新视觉：与钉死项同一种
「固定启用」标签（无开关）、同一个原因段位置，只新增一句原因（三段式：状态「固定启用」、原因「必备插件「<显示名>」运行时依赖
此项，因此此项无法单独停用」、后果「会随其保持启用」），必备插件按开关表里的显示名称呼，不吐插件标识。开关按钮的悬浮提示
由包名改为显示名（S-APP-29 同一条规则的漏网处）。宿主拒绝启停时不再吞错：App 经既有错误提示通道原样说出宿主给的理由
（宿主只回机器码时退回通用句），并把开关弹回真实状态。

**实现验收（S-APP-29）**：`IMPL=1 node assets/render-d1-capability-card.mjs` 截实现真身，脚本自检名称下不再有第二行、亮 / 暗 /
390px 无横向溢出；与设计图逐卡对照一致（名称、说明、徽标、原因段、模型摘要、开关位置不变，卡片收短一行）。缺显示名时的退路由
包名改为「未命名插件」（清单 title 必填，真机走不到；模型配置弹窗标题同改）。

![S-APP-29 实现验收（亮）](assets/ux-d1-capability-card-impl-light.png)
![S-APP-29 实现验收（暗）](assets/ux-d1-capability-card-impl-dark.png)
![S-APP-29 实现验收 390px（亮）](assets/ux-d1-capability-card-impl-narrow-light.png)

**`@topos/ui` 成员语义（同片，非界面）**：见 tasks §10.15 已知口子更新；不改任何像素。

### 23.28 移除桌面宠物：可见入口 UX 初稿（S-APP-30，v1，2026-10-11，状态：初稿）

依据：用户裁决（2026-10-11）丢弃桌宠特性、C9 取消（§23.4）。本节只管用户看得见的那一半；包、Desktop 原生窗口与
命令、Host 配置字段等非界面删除见实现记录。

现状 → 目标（局部图，不重画整页；虚线框为删除的元素，其余元素外观不变、相邻元素顺次补位）：

1. **「插件」页 · 内置插件**：「桌面宠物」整张卡消失，不留停用态、不留占位；
2. **设置导航**：插件贡献的「桌面宠物」设置项与其页面一并消失，导航不留空入口；
3. **输入框旁的宠物**：插件贡献的 composer 附加界面消失，输入框宽度与工具条不变；
4. **桌面上的独立宠物窗口**：桌面端不再创建该窗口；关闭主窗口时是隐藏还是退出，只由既有的「后台运行」设置决定
   （此前「桌宠独立运行且可见」也会让关闭只隐藏，该分支随之删除）。

![S-APP-30 现状 / 目标（亮）](assets/ux-remove-desktop-pet-v1-light.png)
![S-APP-30 现状 / 目标（暗）](assets/ux-remove-desktop-pet-v1-dark.png)
![S-APP-30 现状 / 目标 390px（亮）](assets/ux-remove-desktop-pet-v1-narrow-light.png)

设计源：`assets/remove-desktop-pet-v1.html`（引用 App 主题 token），渲染脚本 `assets/render-remove-desktop-pet.mjs`
（亮 / 暗 / 390px，自检无横向溢出）。

交互约定：无新增交互、无新状态。入口整体删除而非禁用，因此不存在空态、禁用态或错误态需要新画；用户此前保存的宠物
数据与偏好留在磁盘上不删除、也不再读取，界面上不出现任何关于它们的提示（与 §23.3 旧会话目录同一处置）。
验收映射：亮 / 暗、390px 窄窗口无横向溢出；「插件」页与设置导航的键盘焦点顺序只是少了被删的那一项；不含规则判定
不了的产品问题。

#### 23.28 实现记录（2026-10-11，分支 `feat/remove-desktop-pet`）

初稿提交在前（`29d979dd5`），删除在后，先后由 git 历史证明。界面上四处入口全部是「整体删除」：插件卡与设置项本来
由清单贡献，插件包与发行条目删除后自然消失；输入框附加界面同理；独立窗口随 Desktop 的静态窗口一起删除。没有新增
任何可见元素，因此实现验收按初稿逐项核对删除即可，不另截实现图。

- **删除面**：`@topos/plugin-desktop-pet` 整包（含 287 个 LFS 对象）与发行条目；App 的宠物组件、引擎钩子、
  独立窗口桥、偏好同步、状态字段与首帧缓存字段、gallery 宠物夹具；Host 的 `petVisible/selectedPetId/petScale/
petIndependent` 与 `desktop.remember-pet-independent`；Desktop 的 `desktop-pet` 窗口（两份配置）、能力边界里的窗口
  标签、8 条宠物命令与独立运行开关、`desktop_pet_pointer.rs`、透明度强制与只为它存在的 `objc2-app-kit` /
  `objc2-web-kit`（`show_main_window` 不再暴露给页面），关窗策略收敛为「后台运行且托盘在」才隐藏；
  `build-sidecar` 的 `sidecarAssets` 退出口；`tools/pet-video` 与宠物发布 / 审计 / 拼条脚本、`docs/topos-pet-publishing.md`、
  根脚本 `pet:*`、`create-desktop-pet` 技能与 `publish-pet.mjs`（连同只服务它们的 `sharp`、`ffmpeg-static`）；
  验收包的桌宠所有权用例；`.gitattributes` 中的 LFS 规则；平台测试树门禁 `KNOWN_APP_DEBT` 十条清零后删表。
- **用户数据**：盘上不删任何东西。`<数据根>/desktop/pets/`、文档区 `plugin-settings/desktop-pet.json` 与
  `plugins/desktop-pet/` 不再有读者；`desktop/config.json` 里的遗留字段读取时静默忽略，写配置改为垫在盘上原样对象
  之上，因此无关写入不会抹掉它们（Host 用例钉住，去掉垫底或外观垫底各精确红 1 条）。`topos.first-paint.v2` 只是绘制
  缓存，读取时忽略宠物字段、不抬版本，下次写回时自然消失；`topos.desktop-pet.snapshot` 不再读写。
  `desktop.remember-pet-independent` 此后按未知方法拒绝。
- **台账**：Desktop Pet 行记为「已移除」（不是「关闭」：关闭指迁出后平台零引用，这里是特性不再存在）；
  `platform-plugin-ownership` 认这一状态，并要求该包确实不在仓里（反转判据精确红 1 条）。
- **验证**：全仓 build / typecheck / lint 通过；`pnpm -r test` 41 个包全过（App 488 文件 2978 条、Host 211 / 1183、
  验收 186 / 738、Desktop vitest 147 + cargo 91）；`pnpm -r test:coverage` 全过（Host 93.42 / 89.21 / 96.17 / 93.42，
  阈值 93 / 87 / 95 / 93）；`pnpm test:tools` 239 条；App 与 Team 的 `test:browser` 103（1 跳过）与 4 条；
  `node tools/verify-plugin-removal.mjs --empty` 结论通过；锁文件 `prettier --check` 与 `--frozen-lockfile --offline` 通过。
- **体积（macOS aarch64 本机包，ad-hoc 签名，`codesign --verify --deep --strict` 退 0）**：`小搭.app` 2.0 GB（`du -sk`
  2,076,876 KB）→ 597 MB（610,840 KB）；主程序 `topos-desktop` 514,919,392 → 22,913,728 字节；`plugin-catalog/` 1.3 GB →
  332 MB；签名封存文件 28,073 → 26,965。tauri 的 `bundle_dmg.sh` 在本机无界面环境下失败（Finder 排版步骤），dmg 改用
  `hdiutil create -format UDZO` 直出作近似：307,834,662 字节（此前 tauri dmg 1,672,625,607 字节；两者布局不同，只作量级对比）。

### 23.29 智能体 owner surface 目录与组建弹层修复（S-TEAM-01，v1，2026-10-12，状态：已实现待验收）

**根因裁决**：C6 硬切后，「智能体」一级页面运行在 Team 插件自己的隔离 iframe 中，但 Agent 目录正文仍通过
`SurfaceContext.agentCatalogSlot` 接收宿主的 React 渲染函数。函数与 React 节点不能跨 iframe；独立入口只取得
`catalog.read({ kind: 'summons' })`，因此页签数量能从同一份目录算出，正文却没有任何可渲染内容。Agent 小队走了本地
降级列表，所以没有消失，但形成了与旧宿主卡片完全不同、未经 owner surface 尺寸验收的第二套界面。修复不撤销 iframe，
而是让 owner 使用已经跨边界取得的 summons 数据自行渲染 Agent 与小队目录；宿主不再向插件注入 UI。

目录采用一行一项：左侧身份图形，中间名称、来源与一行能力摘要，右侧只放运行方式或成员头像与人数，末端保留管理动作。
不再使用多列卡片，长说明在单行内省略并由详情提供完整信息；「随应用提供」是来源说明，不当作状态色。两档目录共享
相同的行高、边界、文字层级与页签到正文间距。成功加载后确实为空时显示明确空态；加载中画与最终行相同的静态骨架；
读取失败保留页签与主动作，在正文显示三段式错误和重试。不得用空白正文表示任何状态。

组建小队继续使用浮层，但高度封顶为视口减去外边距：标题和底部动作固定，正文是唯一的页面级滚动容器；宽屏两列，
640px 以下改单列。候选 Agent 名单可在正文内按既有上限独立滚动，不能再让整个浮层高于视口或出现外壳与表单两条纵向滚动条。

![S-TEAM-01 Agent 目录（亮）](assets/ux-agent-catalog-owner-surface-v1-agents-light.png)
![S-TEAM-01 Agent 小队目录（亮）](assets/ux-agent-catalog-owner-surface-v1-teams-light.png)
![S-TEAM-01 组建小队弹层（亮）](assets/ux-agent-catalog-owner-surface-v1-modal-light.png)
![S-TEAM-01 组建小队弹层 390px（亮）](assets/ux-agent-catalog-owner-surface-v1-modal-narrow-light.png)

暗色对应图为 `ux-agent-catalog-owner-surface-v1-{agents,teams,modal}-dark.png`。可编辑源：
`assets/agent-catalog-owner-surface-v1.html`；确定性渲染：`assets/render-agent-catalog-owner-surface.mjs`。

**交互约定**：入口与页签不变；点击目录行打开既有详情，末端菜单只对可编辑的工作区条目出现；添加、编辑、删除与创建
仍走既有 control，取消、右上角关闭与 Esc 均只关闭当前浮层并把焦点交回触发按钮。进入详情不改变列表滚动位置。
展开/关闭沿用应用浮层既有 motion（进入 180–240ms、退出 140–200ms）；`prefers-reduced-motion` 下取消位移和淡入，遮罩、
边框与焦点仍明确表达浮层状态。

**验收映射**：亮/暗 1280px 覆盖 Agent、Agent 小队和弹层；390px 覆盖弹层单列与无横向溢出；长名称、长摘要、零条目、
加载、失败、禁用管理动作分别验证；键盘可遍历页签、主动作、目录行和菜单，弹层焦点受限且关闭后归位。图片为实现前初稿，
状态“待确认”，不得写成用户已确认。

**实现记录（2026-10-12）**：Team owner 在没有 `agentCatalogSlot` 时，直接把跨边界 summons 与工作区档案折成共享列表；
数量与正文由同一份数据求得，随应用提供项与工作区项只在管理动作上分流。独立入口补齐 Ant Design reset、共享主题 token，
并读取 `appearance.tokens` 设置根节点与 `ConfigProvider`，不再继承 iframe 浏览器缺省样式。小队标题栅格按真实四段信息重排，
窄窗口只保留名称与来源。真浏览器验收在 1280px 与 390px 下均无横向溢出；两张创建弹层均低于视口，页面滚动距离为 0，
正文滚动后标题与动作条位移均为 0。实现仍保留旧 slot 作为进程内兼容入口，但独立 surface 不再依赖它。

变异记录：将无 slot 分支改回 `null`，目录用例精确红 1（找不到「研究员」）；移除根节点外观写入，入口契约用例精确红 1；
两次均逐字节恢复。手工设计缺陷检测对四个界面实现文件返回空结果。

#### v2 纠偏：恢复卡片身份、详情与召唤（S-TEAM-02，2026-10-12，状态：初稿／待确认）

用户验收证实 v1 的“一行一项、不再使用多列卡片”不是等价迁移，而是产品能力回退：它把 main 已有的卡片身份、真实头像、
点击详情和详情内召唤一并删掉。v2 撤销该裁决。Agent 与 Agent 小队继续由 Team 插件 owner 经协议注册，但正文恢复同一套卡片
网格；卡片展示头像、名称、职业、两行能力摘要和最多三个领域标签。头像按目录引用经 `catalog.read({ kind: 'avatar' })` 按需读取，
取不到才使用名字首字兜底，不能在 owner 映射时提前丢弃引用。

整张卡可由鼠标、Enter 或 Space 打开详情弹层；详情复用同一份目录数据，展示头像、能力介绍、擅长领域、快捷提问和（小队才有的）
成员名单。详情底部的唯一主动作是“召唤”；快捷提问与主动作都经版本化平台能力请求“创建新任务 + 选择召唤对象 + 带入开场白”，
Team 插件不得调用 App 私有函数，App 也不得静态 import Team 组件。可编辑工作区条目的编辑与删除仍是次级管理动作。

![S-TEAM-02 Agent 卡片目录（亮）](assets/ux-agent-catalog-owner-surface-v2-agents-light.png)
![S-TEAM-02 Agent 小队卡片目录（亮）](assets/ux-agent-catalog-owner-surface-v2-teams-light.png)
![S-TEAM-02 Agent 详情与召唤（亮）](assets/ux-agent-catalog-owner-surface-v2-detail-light.png)
![S-TEAM-02 Agent 详情 390px（亮）](assets/ux-agent-catalog-owner-surface-v2-detail-narrow-light.png)

暗色对应图为 `ux-agent-catalog-owner-surface-v2-{agents,teams,detail}-dark.png`。可编辑源：
`assets/agent-catalog-owner-surface-v2.html`；确定性渲染：`assets/render-agent-catalog-owner-surface-v2.mjs`。

宽屏网格按可用宽度自动排 2–4 列，卡片不设固定裁切高度；窄屏退为单列。页面仍只有宿主正文一个滚动主人，详情弹层正文内部在
短窗口滚动，背景页面不滚。弹层关闭后焦点回到原卡片；`prefers-reduced-motion` 下取消位移动画但保留遮罩、边界和焦点状态。

### 23.30 整页插件界面改为协议注册的嵌入模块（S-APP-31，v1，2026-10-12；执行域裁决：已裁决（2026-10-13 用户裁决），UX 初稿：待确认）

**根因裁决**：§12 的安全模型把「插件界面不能进入 App bundle」错误地收窄成「所有插件界面都必须在 iframe」。这两个命题
并不等价。现有硬切把 `route`、页面级 `settings` 与转录内联界面放进同一种独立文档，直接切断了宿主的主题、字体、弹层根、
滚动所有权与 React 可组合边界。后续 Skill、MCP、Automation、External Agent 与 Team 分别复制主题令牌、页面 padding、加载壳和
降级列表，只能得到第二套外壳；截图中的黑底嵌亮壳、双重页边距、右键「Open Frame in New Window」、页面空白、头像丢失与嵌套
滚动是同一根因的不同表现，不是五个独立 CSS 缺陷。

本节撤销「所有 Surface 一律 iframe」，但**不撤销插件所有权边界**，更不恢复 main 上曾经存在的静态插件表：

1. `PluginSurfaceDeclaration` 新增闭集 `execution: 'embedded' | 'isolated'`，缺省 `isolated` 保持旧插件兼容；同信任、随应用发布的
   `route` 与页面级 `settings` 声明 `embedded`，转录卡片、输入框附加、会话浮层等需要独立故障或安全边界的界面继续声明
   `isolated`。Host 对来源与槽位做 fail-closed 校验，非 `bundled` 来源一律不得申请 `embedded`（见下方「执行域安全裁决」）。
2. 插件激活时仍由自己的 `registrar.register('surface', id, contribution)` 注册实现入口与导出名；manifest 只声明能力上限。Host
   只在同一 owner、同一 generation 的声明与贡献相符时签发短期 Surface 会话。App 不 import 插件包、不维护插件 id switch，
   也不接收包路径；它只拿到会话绑定的模块 URL、执行域与协议版本。
3. `embedded` 入口是自包含 ESM，导出版本化 `mountPluginSurface(container, port)`。App 的通用加载器创建普通 DOM 容器并动态
   import 签发模块；插件在容器内建立自己的 React root，卸载时返回 disposer。`port` 是**API 约定**：它只把现有 schema 校验后的
   请求、主题、topic 与生命周期能力交给插件，App 不主动把 store、React root、原始 sidecar transport 或文件系统对象递给插件。
   **这不是安全边界**——同一 realm 里插件模块不经 port 也够得着这些东西（见下方「执行域安全裁决」）。App bundle 中仍没有任何
   插件实现字节。
4. `isolated` 继续使用 `<iframe sandbox="allow-scripts">` 与一次性 nonce / MessagePort。两种执行域共用同一套 Surface request
   dispatcher、session token、owner/generation 校验、加载/失败态与排空语义；区别只在模块装载和端口运输，不再复制业务协议。
5. 嵌入模块资源继续由 Desktop 的 `topos-plugin:` 受控协议交付。Host 在每次请求重新核对 catalog 摘要、owner、generation、
   session 与包内路径；响应使用精确 MIME、`no-store`、`nosniff`。旧的无会话 `/plugin-asset/<id>/<path>` 不恢复。

**执行域安全裁决（2026-10-13 用户裁决，正式）**：接受 `embedded`，并且**明确它是完全信任**，不是另一种隔离。

- **前提**：§23.1–§23.5 已裁定「没有第三方插件」——旧 `toposKernel` 轨删除、`<TOPOS_HOME>/plugins/` 不参与 discovery、
  运行时只装发行 catalog 选中的 bundled 插件。bundled 插件与 App 同仓、同发行、同签名，其代码与 App 自身代码地位相同，
  对它们设防不改变攻击面：能改 bundled 插件字节的人同样能改 App 字节。
- **embedded 等于完全信任**：插件模块经动态 `import()` 进入 App 主 realm、与 App 同源。它能直接拿到 `window`、`document`、
  App 的全部内存（store、React 树、已建立的 sidecar 连接），以及 `window.__TAURI_INTERNALS__`——后者意味着
  `invoke('mint_ticket')` 可以换一张握手票据，进而建立一条与 App 权限**一字不差**的完整控制面连接（见
  `packages/topos-desktop/src-tauri/src/lib.rs` 的 `mint_ticket`）。
- **同 realm 下 port 不是边界**：「port 不暴露 App store／原始 transport」「请求经同一份 schema、owner、session 校验」
  只约束**守规矩的插件经 port 走的那条路**，用来保持协议形状、所有权归属与可替换性；它挡不住插件绕开 port。设计、spec、
  代码注释与验收记录一律不得把它写成安全隔离。真正的安全门只有一道：**Host 只给 `source === 'bundled'` 的插件签发
  embedded 会话**（`packages/topos-host/src/plugin-surface.ts`，用例以合成的非 bundled 目录条目证明该分支会拒绝）；App
  目录解析同样整条丢弃非 bundled 来源的行。
- **为什么可以接受**：在只有 bundled 来源的前提下，iframe 隔离防的是一个不存在的对手，代价却是真实的——主题、字体、
  portal、滚动所有权全部断开（本节根因段）。权衡后选择同 realm。
- **重新放开非内置来源时的硬条件**：将来若另立 change 放开任何非 bundled 来源（§23.2 的「未来真有第三方插件」），该来源的
  插件**必须回到 `isolated`**；或者在放开之前，先给 `mint_ticket` 与全部 Tauri IPC 做**调用来源隔离**（例如按 webview／
  frame 来源或 capability 作用域区分 App 自身与插件模块，使插件模块拿不到票据与原生命令），并重新评审本裁决。只改
  `plugin.source` 判据、不做这两件之一，等于把第三方代码放进 App 的完全信任域。

**`conversation.create` 的召唤归属（2026-10-13）**：插件界面经 `conversation.create` 带 `summon` 新建任务时，App 的通用
请求裁决只放行 `summon.provider` 为**发起界面所属插件自己**、**该插件清单声明依赖的插件**（目录行 `dependencies`，含可选依赖），
或平台自己的 `expert-package`（不属于任何插件，任何 runtime 界面经 `catalog.read` 本就读得到）；其余一律以明确错误拒绝、不触达
平台。「有权使用」即「声明了依赖」：召唤目录对界面是公开可读的，但以别家插件的身份发起召唤必须经清单显式声明。这条判据对
embedded 与 isolated 一视同仁；对 embedded 而言它同样只是 API 约定（见上一段）。

**UX 初稿**：S-APP-31 恢复 main 已建立的信息层级，而不恢复它的静态装配。页面标题、宿主正文与插件内容处于同一文档工作面；
横向页边距只由 `--space-page-inline` 提供一次，纵向滚动只归宿主 `.body`，插件根不再设置 viewport 高度或页面级 padding；真实头像、
长摘要、弹层与焦点环由 owner 自己渲染，但继承同一主题与 portal 文档。定时任务空态不再出现暗色矩形。窄窗口保持同一信息顺序，
只隐藏次要元数据，不截断主动作。

![S-APP-31 智能体嵌入 Surface（亮）](assets/ux-embedded-surface-parity-v1-agents-light.png)

![S-APP-31 定时任务嵌入 Surface（暗）](assets/ux-embedded-surface-parity-v1-automation-dark.png)

![S-APP-31 智能体嵌入 Surface（390px）](assets/ux-embedded-surface-parity-v1-agents-narrow-light.png)

完整亮／暗稿还包括 `ux-embedded-surface-parity-v1-{agents,automation}-{light,dark}.png`。可编辑源：
`assets/embedded-surface-parity-v1.html`；确定性渲染：`assets/render-embedded-surface-parity.mjs`。

**设置 Surface 补稿（应用主题）**：设置弹窗沿用同一协议边界。宿主拥有遮罩、标题栏、关闭动作、弹窗尺寸与唯一滚动容器；
插件只在内容容器内渲染主题、样式、壁纸与排版设置，不重复输出整页标题、页面背景、viewport 高度或内层滚动壳。
亮色宿主不得嵌入深色页面块；窄窗口改为近全屏弹窗，信息顺序不变，设置行由双列转单列。关闭后焦点返回“打开设置”。

![S-APP-31 应用主题设置嵌入 Surface（亮）](assets/ux-app-theme-settings-embedded-v1-light.png)

![S-APP-31 应用主题设置嵌入 Surface（390px）](assets/ux-app-theme-settings-embedded-v1-narrow-light.png)

可编辑源：`assets/app-theme-settings-embedded-v1.html`；确定性渲染：
`assets/render-app-theme-settings-embedded.mjs`。图片为实现前初稿，状态“待确认”。

**应用主题设置实现验收（2026-10-12）**：根因不是弹窗样式，而是 `@topos/plugin-app-theme` 仍将设置入口声明为旧的
`isolated` HTML，宿主依协议创建 iframe，因而同时出现深色独立页面、重复页头、内外边距与双滚动。修复只发生在插件所有者内：
清单与运行时 contribution 均改为注册 `embedded` 模块，模块通过 `mountPluginSurface` 挂载并返回 disposer；宿主继续使用通用动态加载器，
`@topos/app` 未新增插件依赖、owner 分支或插件 ID 特判。开发桌面端实测：目录仍有 25 个内置插件；“应用主题设置”仅保留宿主标题、
亮色连续背景、单层内容边距和宿主滚动容器，不再出现 iframe 黑块或内层整页壳。

**消息助理补稿（S-APP-31-MSG，v1，2026-10-12，状态：初稿／待确认）**：消息助理 route 不再刷独立文档背景、viewport
高度或内层页面滚动；正文直接进入宿主工作面。连接管理弹层必须 portal 到应用文档，由全局浮层账本拥有遮罩、焦点、Esc、关闭后焦点
归还与唯一滚动容器，遮罩覆盖侧栏和正文，不得被插件 Surface 的矩形边界裁切。插件仍通过协议注册自包含 embedded ESM；App 不导入
消息助理组件，也不按插件 ID 分支。

![S-APP-31-MSG 消息助理全局弹层（亮）](assets/ux-assistant-channels-global-overlay-v1-light.png)

![S-APP-31-MSG 消息助理全局弹层（暗）](assets/ux-assistant-channels-global-overlay-v1-dark.png)

![S-APP-31-MSG 消息助理全局弹层（390px）](assets/ux-assistant-channels-global-overlay-v1-narrow-light.png)

可编辑源：`assets/assistant-channels-global-overlay-v1.html`；确定性渲染：
`assets/render-assistant-channels-global-overlay.mjs`。验收：页面背景连续；只有宿主页面滚动；弹层遮罩覆盖整窗；弹层主体在宽屏居中、窄屏近全屏；
关闭后焦点返回触发按钮；减少动态效果时取消位移与补间但保留遮罩、边界和焦点状态。

**消息助理实现验收（2026-10-12）**：根因确认是 route 与会话设置两张 Surface 都省略 `execution`，协议按缺省值
`isolated` 装入 HTML；插件的 `body` 背景、20px 内边距与 AntD portal 因此分别成为背景断层、双边距和被 iframe 裁切的弹层。
修复只发生在插件所有者内：清单和运行时 contribution 共同注册 `dist/surface-app/embedded.js`，分别导出 route 与 overlay
挂载函数并返回 disposer；连接详情、授权和管理弹层改走应用级 `AppModal`。`@topos/app` 未新增插件依赖、owner 分支或插件 ID
特判。最新开发桌面端实测：页面背景与宿主连续、无 iframe 文档边距；微信连接设置遮罩覆盖侧栏与正文，弹层在整窗居中且正文仅由弹层
滚动。变异检验先暴露子串断言无法区分错误别名（0 红），将断言提升到精确导出后，同一改名变异精确红 1；实现均逐字节还原。

**技能列表补稿（S-APP-31-SKILL，v1，2026-10-12，状态：初稿／待确认）**：技能 owner
保留搜索、来源筛选、安装、详情、加入新任务和删除能力，但目录从四列等高卡片改为一行一项。
左侧是真实头像或稳定降级图形；中间是名称与说明，宽屏说明单行省略、窄屏最多两行；右侧仅保留
来源、加入新任务与可删除项的删除动作。整行打开详情，动作按钮独立可聚焦且不触发详情。目录不再
设置固定卡片高度或裁切整个条目，长名称允许换行，完整正文仍由详情弹层提供。宽屏保持高密度浏览，
620px 以下工具栏分行、来源标签隐藏；加入新任务与删除动作仍保持可见。

![S-APP-31-SKILL 技能列表（亮）](assets/ux-skill-list-embedded-v1-light.png)

![S-APP-31-SKILL 技能列表（暗）](assets/ux-skill-list-embedded-v1-dark.png)

![S-APP-31-SKILL 技能列表（390px）](assets/ux-skill-list-embedded-v1-narrow-light.png)

可编辑源：`assets/skill-list-embedded-v1.html`；确定性渲染：
`assets/render-skill-list-embedded.mjs`。该补稿落实本节既有的“技能覆盖列表而非等高卡片”裁决，
不改变插件协议、控制面或 App 所有权边界。

**技能列表实现验收（2026-10-12）**：根因是 `@topos/plugin-skill` 的 embedded owner 仍以四列
等高卡片渲染目录，并同时使用固定最小高度、卡片级 `overflow: hidden`、名称单行省略和说明两行
截断。修复只修改插件自有 Surface：目录改为具有 `list`／`listitem` 语义的一行一项列表，名称可
换行，说明使用整行可用宽度，来源与行内动作独立；390px 下隐藏来源但保留加入新任务和删除。
`@topos/app` 未新增技能插件依赖、owner 分支或插件 ID 特判。最新开发桌面重启并重新生成插件
摘要后，10 份技能以真实头像／降级头像、名称、说明、来源和动作连续呈现。将列表语义故意改为
`group` 的变异精确红 1 条，逐字节还原后插件全包 33 份、227 条用例通过。

**知识库实现验收（2026-10-12）**：根因是 `@topos/plugin-wiki` 的清单仍指向
`dist/surface-app/index.html` 且省略 `execution`，运行时 contribution 也仍注册旧的
`./surface/entry.js` React definition。协议因此按缺省 `isolated` 创建 iframe，而独立页又把
`html/body/#root` 设为满高、禁止外层滚动并绘制自己的页面底色，形成深色矩形、重复页边距与
内层滚动。修复只发生在 Wiki owner 内：清单和运行时 contribution 共同注册
`dist/surface-app/embedded.js` 的 `mountPluginSurface`；挂载函数使用宿主签发的 client，只有独立
调试页才自行连接、关闭 client 和绘制文档根主题。`@topos/app` 未增加 Wiki import、owner 分支或
插件 ID 特判。最新开发桌面端实测：知识库空态与宿主亮色工作面连续，页面标题、工具栏和空态只保留
一层宿主页边距，窗口内无第二条页面滚动。将 manifest 执行域改回 `isolated` 的变异精确红 1 条，
随后逐字节还原。

**交互与状态**：入口、页签、筛选、添加、编辑、删除、详情与既有 owner 流程不变；加载时使用与最终内容同尺寸的静态骨架，失败时
保留页面标题与真实重试动作，空态明确说明下一步。插件停用、升级或 Surface 离开当前路由时立即调用 disposer，取消订阅并撤销旧
session。弹层使用宿主文档 portal，关闭后焦点回到触发控件。模块首次打开按需加载，后续在同一摘要 URL 下复用浏览器模块缓存，
不得为等待 iframe 握手阻塞首屏。`prefers-reduced-motion` 下取消位移与补间，状态仍由文字、边界和焦点表达。

**验收映射**：智能体覆盖真实头像、Agent／小队切换、长名称、详情与组建弹层；技能覆盖列表而非等高卡片、搜索／来源筛选与长说明；
MCP 覆盖目录、配置与授权；Agent 运行时覆盖首屏骨架、增量状态与保存；Automation 覆盖空态、列表、编辑与运行记录。每页在亮／暗、
1440px、390px、键盘与减少动态效果下对照；检查只有一层页边距、一条页面滚动、无 iframe 右键菜单、无背景断层。图片为实现前初稿，
状态“待确认”，不得写成用户已确认。

### 23.31 目录树状态切换保持布局稳定（S-APP-32，v1，2026-10-12，状态：初稿／待确认）

**根因裁决**：会话行使用 `gap: 8px` 的 flex 布局，但空闲状态完全移除 13px 状态图标；宿主广播把会话从空闲改为运行、排队、
待确认或失败时，图标和相邻间距共 21px 被临时插入，标题与时间随之横移。点击目录项会触发当前会话 attach，因而用户把后续相位更新
感知成“点击使整个目录树抖动”。这不是选中态、iframe 或插件注册边界造成的。

**UX 初稿**：每行固定保留一个 13px、无语义的状态轨道；空闲时轨道为空且不暴露状态文案，非空闲时由既有状态组件填入。
标题、时间、命中区域和行高在相位切换前后保持不变。状态图标的字形、颜色、旋转和减少动态效果行为不变。

![S-APP-32 目录树状态位（亮）](assets/ux-sidebar-task-status-stability-v1-light.png)

![S-APP-32 目录树状态位（暗）](assets/ux-sidebar-task-status-stability-v1-dark.png)

可编辑源：`assets/sidebar-task-status-stability-v1.html`；确定性渲染：
`assets/render-sidebar-task-status-stability.mjs`。图片为实现前初稿，状态“待确认”。

### 23.32 内置插件按待办程度排序并压紧信息层级（S-APP-33，v1，2026-10-12，状态：初稿／待确认）

**根因裁决**：`CapabilityPane` 直接按 `plugin.list` 的宿主返回顺序渲染，配置缺口、普通可切换项与固定启用项没有阅读优先级；
模型摘要与配置按钮又共同留在正文列内，使有模型槽的行被撑成额外两层，按钮无法和开关／固定状态共享最右动作轴。问题属于 App
对协议清单的通用投影，不属于插件清单、插件 owner 或加载协议；修复不得引入插件 ID、包名或插件组件特判。

**UX 初稿**：列表按状态稳定分成三档：`needsConfig` 有值的条目最先，普通可切换／受部署管理／被依赖阻塞的条目居中，
`pinned` 或 `requiredBy` 表示的固定启用项最后；同档保留宿主顺序。每行压成图标、正文、动作三列，名称与说明是主阅读轴，
模型摘要退为一行辅助信息，配置入口进入最右动作列的末端并与开关或“固定启用”状态并排。窄窗口按 DOM 顺序把动作折到正文下方，
不改变键盘顺序。排序仅消费 `CapabilityRow` 已有语义字段，模型配置弹层与启停命令保持原协议。

![S-APP-33 内置插件状态排序与紧凑列表（亮）](assets/ux-plugin-capability-order-v1-light.png)

![S-APP-33 内置插件状态排序与紧凑列表（暗）](assets/ux-plugin-capability-order-v1-dark.png)

可编辑源：`assets/plugin-capability-order-v1.html`；确定性渲染：
`assets/render-plugin-capability-order.mjs`。图片为实现前初稿，状态“待确认”。

### 23.33 技能目录启动新对话与只读 Markdown 详情（S-APP-34，v1，2026-10-12，状态：初稿／待确认）

**根因裁决**：技能 owner 把 `skill.read` 返回的 Markdown 全文直接绑定到 `Input.TextArea`，并通过
`skill.write` 暴露“保存”，所以标题、列表、强调与代码都以源码显示；这不是 Markdown 渲染器失效。
目录加号则调用 `composer.insertText`，只能修改当前会话草稿，不能满足“用此技能发起新对话”。现有
`conversation.create` 又把召唤引用设为必填，错误地把通用的“新建对话并预置草稿”能力收窄成了
“召唤一位并新建”。修复扩展通用协议为可选召唤，不在 App 中识别技能 ID、技能语法或导入技能插件。

**UX 初稿**：目录参考用户给定的三列紧凑卡片。卡片以真实头像、名称和两行说明为主阅读轴，来源降为
辅助信息；右上角加号是单一直接动作，创建新对话并预置 `@skill{name}`，不会先打开详情或修改当前草稿。
卡片主体打开只读详情；详情剥离 YAML frontmatter，使用 owner 内只含静态 Markdown 语义与安全清洗的
轻量阅读器渲染正文，页脚只有“使用此技能发起新对话”，不再出现文本框、保存或编辑状态。这里明确不复用
转录的完整阅读器：技能说明不需要流式分段、Shiki 或 Mermaid，把后两者卷入 embedded 单文件会令产物从
1.76 MB 膨胀到 16.25 MB，并直接复活用户已经报告过的首次展示迟缓。搜索、来源筛选、安装与可删除技能的删除能力保留。
宽屏三列、中宽两列、620px 以下一列；页面和详情各只有一个滚动 owner，键盘顺序与视觉顺序一致。

![S-APP-34 技能目录（亮）](assets/ux-skill-catalog-v2-light.png)

![S-APP-34 技能目录（暗）](assets/ux-skill-catalog-v2-dark.png)

![S-APP-34 技能目录（390px）](assets/ux-skill-catalog-v2-narrow-light.png)

![S-APP-34 技能只读 Markdown 详情](assets/ux-skill-reader-v2-light.png)

可编辑源：`assets/skill-catalog-reader-v2.html`；确定性渲染：
`assets/render-skill-catalog-reader-v2.mjs`。图片为实现前初稿，状态“待确认”。本补稿取代
S-APP-31-SKILL 的“一行一项”目录裁决；插件 owner、协议注册和 App 通用 effect 边界保持不变。

**实现记录**：`conversation.create` 的 `summon` 改为可选，App 只消费通用
`(summon | undefined, prompt)` effect；技能 owner 自己把 `@skill{name}` 作为 prompt 交给平台。主包没有
导入技能包、识别技能名称或拼接技能语法。变异把 effect 退回当前输入框插入时精确红 1 条；frontmatter
变异先在 UI 层 0 红（解析器恰好吞掉 YAML），将判据下沉到正文规范化函数后同一变异精确红 1 条，均已还原。

### 23.34 插件页面入口聚合为动态「更多」（S-APP-35，v1，2026-10-12，状态：已实现／待验收）

**根因裁决**：协议已经把 route surface 分成 `navPlacement: 'primary'` 与缺省两档，但 App 把缺省档逐项
平铺为一级导航，导致每增加一个插件页面就永久占一行。问题属于宿主对通用目录的投影，不是 iframe、插件
执行域或具体 owner 的问题。修复不得在 App 中枚举消息助理、MCP、Wiki、智能体等插件 ID；页面是否进入
一级导航仍由插件清单声明，缺省页面只改变宿主呈现方式。

**UX 初稿**：一级导航保留宿主「插件」和由技能插件声明为 primary 的「技能」；所有缺省 route surface
按目录既有顺序进入单一「更多」浮层。当前路由属于浮层时，「更多」与对应菜单项同时给出选中态；点击菜单项
先按通用 route ID 导航，再关闭浮层。没有缺省页面时不显示「更多」。展开与折叠侧栏使用同一菜单，键盘可
聚焦触发器和每个页面，Escape 关闭并把焦点交还触发器。打开采用 160ms 以内的淡入／轻微位移；减少动态
效果时取消位移，页面能力与状态不依赖动画。

![S-APP-35 动态更多导航（亮）](assets/ux-plugin-nav-more-v1-light.png)

![S-APP-35 动态更多导航（暗）](assets/ux-plugin-nav-more-v1-dark.png)

可编辑源：`assets/plugin-nav-more-v1.html`；确定性渲染：`assets/render-plugin-nav-more.mjs`。图片为实现前
初稿，状态“待确认”。该稿只改变目录投影；插件仍提供标题、图标、route ID、顺序与页面模块，App 不导入
插件代码，也不识别任何具体插件。

**实现记录**：App 新增通用 `SidebarPluginNavigation`，严格按目录的 `navPlacement` 分流；宿主「插件」与
primary surface 常驻一级，缺省 surface 进入单一「更多」。技能 owner 在自身清单声明 primary，产物 owner
回到缺省档；App 没有导入插件包、枚举插件 ID 或重建页面标题。完整 App 回归 489 份／2989 条通过，技能与
产物清单用例各 3 条通过，类型检查与定向 lint 通过。变异把缺省页面重新平铺后精确红 3 条，随后逐字节还原。
最新开发桌面已完成全量插件发行重建并启动；原生窗口视觉核对因 macOS 当前锁屏留待解锁后验收。

#### 23.34 v2 「我的文件」恢复固定入口（S-APP-35B，2026-10-13，状态：初稿／待确认）

**用户证据**：聚合规则落地后，「我的文件」跟随缺省 route surface 进入「更多」，高频文件入口从
一级导航消失。协议此前已经裁决 `navPlacement: primary + order` 是 owner 声明固定入口的唯一方式，
因此本次不在 App 识别产物插件、surface id 或“我的文件”标题；由产物 owner 恢复 primary 声明，宿主
继续只认 placement 与 order。

![S-APP-35B 我的文件固定在新建任务下](assets/sidebar-files-primary-v2.png)

可编辑源：`assets/sidebar-files-primary-v2.svg`。图片为实现前初稿，状态“待确认”。一级导航顺序遵循
既有裁决：新建任务 → 按 order 排列的 primary 插件页面 → 宿主插件目录 → 缺省页面的更多菜单。
“我的文件”取最低 order，因此稳定紧邻“新建任务”；“技能”仍由技能 owner 自行声明 primary，其他页面
继续进入“更多”。App 目录只接受 bundled 插件；发行组合门禁要求所有 bundled primary order 全局唯一，
避免另一个 owner 合法复用 `0` 后靠字典序插到“我的文件”之前。折叠侧栏使用相同顺序与 tooltip，当前页
状态不依赖颜色。

### 23.35 插件弹窗只保留一张连续表面（S-APP-36，v1，2026-10-12，状态：初稿／待确认）

**用户证据**：记忆设置与轨迹弹窗正文出现整块纯白页面，与宿主标题栏和弹窗表面形成明显断层。两处清单仍
省略 `execution`、指向独立 HTML，协议按缺省 `isolated` 建立 iframe；独立文档又在
`html/body/#root` 绘制自己的 `--card`。因此这不是 Modal token 或单张卡片的颜色错误，而是宿主弹窗里嵌入了
第二张页面。继续在 App 里覆盖 iframe 背景只会保留错误架构，并且仍切断 portal、主题与滚动边界。

**UX 初稿**：宿主保留唯一的实色弹窗表面、标题、遮罩与滚动容器；记忆和轨迹 owner 只绘制正文、工具栏、
记录边界与状态，不再绘制文档白底。内容区背景透明，卡片只以一圈边界表达记录归属；亮／暗主题沿用宿主同名
token。关闭、搜索、筛选、编辑与记录详情行为不变。实现方式是 owner 按协议注册 embedded ESM；App 继续只用
通用目录与加载器，不导入 owner 包、不识别插件 ID。

![S-APP-36 记忆弹窗连续表面（亮）](assets/ux-plugin-overlay-continuous-surface-v1-memory-light.png)

![S-APP-36 轨迹弹窗连续表面（暗）](assets/ux-plugin-overlay-continuous-surface-v1-trajectory-dark.png)

可编辑源：`assets/plugin-overlay-continuous-surface-v1.html`；确定性渲染：
`assets/render-plugin-overlay-continuous-surface.mjs`。图片为实现前初稿，状态“待确认”。

**实现记录**：Memory 与 Trajectory 的 manifest 与运行时 contribution 现在都指向 owner 自建的
`embedded.js`，宿主签发的 surface client 作为挂载参数交给 owner，卸载时不越权关闭。独立 HTML
仅留作 owner 调试入口；嵌入构建移除文档壳选择器并将轨迹根表面改为透明。App 未引入 Memory /
Trajectory 代码或插件 ID。两个 owner 包全量 53 份、357 条用例、类型、lint、双模式构建与
Impeccable 检测通过；将 Memory 执行域退回 `isolated` 时定向用例精确红 1 条，逐字节还原后全绿。

### 23.36 侧栏页脚跨路由保持固定几何（S-APP-37，v1，2026-10-12，状态：初稿／待确认）

**根因裁决**：真实 Tauri 窗口中，切换「我的文件」前后侧栏容器与「设置」入口的纵向坐标没有变化；用户
两张证据图的窗口宽高与裁剪范围不同，因此不能把图片中的绝对坐标差直接归因于路由或 iframe。实际缺口在
宿主侧栏本身：「设置」是唯一没有复用侧栏导航几何的 Ant Button，展开态宽度、内边距、对齐与命中高度仍由
框架缺省样式决定；窗口宽度、字体或运行时样式顺序变化时，它会与上方导航产生可见错位。插件 iframe 不接触
宿主侧栏 DOM，也没有修改宿主窗口尺寸的协议能力，不能作为这一现象的修复点。

**UX 初稿**：页脚保留一条分隔线，设置入口与一级导航复用同一套 36px 行高、左右内边距、图标轨道、圆角和
焦点规则；页脚容器固定占据侧栏最后一行，中间任务区独立滚动。宿主页、embedded 插件页与 isolated 插件页
切换时，设置入口的左右边线、底部间距和命中区域完全相同。折叠态继续使用统一的 40px 图标命中区。

![S-APP-37 侧栏页脚位置稳定（亮）](assets/ux-sidebar-footer-stability-v1-light.png)

![S-APP-37 侧栏页脚位置稳定（暗）](assets/ux-sidebar-footer-stability-v1-dark.png)

可编辑源：`assets/sidebar-footer-stability-v1.html`；确定性渲染：
`assets/render-sidebar-footer-stability.mjs`。图片为实现前初稿，状态“待确认”。
