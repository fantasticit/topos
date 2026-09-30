# 统一插件边界：插件不再侵入 core、host 与 app

## 为什么

Topos 现在有两套名字都叫“插件”的机制，但只有一套是真正的插件机制：

1. `packages/topos-plugin-*` 是随仓发布的**编译期能力块**。它们由 `@topos/host`、
   `@topos/cli` 与 `@topos/app` 逐个 `import`，再分别加入能力表、工具表、提示词目录、
   Agent extension、控制面与页面路由。
2. `<TOPOS_HOME>/plugins/` 下的**运行时内核插件**通过 `toposKernel` 清单发现，经过摘要授信，
   再调用 `activate(registry)`。只要使用既有贡献类型，新增这类插件不需要修改 core、host 或 app。

这不是术语问题。当前 17 个 `topos-plugin-*` 包没有一个声明 `toposKernel`；相反，现有 MCP
连接器与消息渠道提供方已经使用运行时注册协议。于是新增一个官方能力通常要同步修改：

- `@topos/host` 的 `CAPABILITY_BLOCKS`、`run-wiring.ts`、提示词目录、控制面、后台生命周期；
- `@topos/app` 的 `PLUGIN_SURFACES`、图标与说明映射、RPC 端口和页面组合；
- `@topos/cli` 的另一份能力装配；
- 新贡献类型还要扩大 `@topos/core` 的清单词汇与注册面。

结果是：代码已经搬出 core，**所有权没有搬出去**。插件包不是一个可被发现、自描述、激活、
停用和卸载的垂直单元；host 与 app 仍然是插件身份的真正主人。

`topos-pluggable-core` 曾裁决“只有一种插件”，并声明新增能力不再修改两个组合根与 app 的分派链。
当前实现重新形成“能力块 / 内核插件”两路，已经违反该裁决。本 change 负责完成那次没有完成的
控制反转，并迁移全部现有插件，不保留永久兼容双轨。

## 目标

1. **一种插件协议、两种来源策略。** 随发行插件与用户安装插件使用同一份静态清单、同一份
   `activate()` 注册协议与同一套撤销语义；差别只在发现位置与授信策略。
2. **新增插件零侵入。** 一个只使用既有插件 API 的新插件加入后，`packages/topos-core/**`、
   `packages/topos-host/**`、`packages/topos-app/**`、`packages/topos-cli/**` 与
   `packages/topos-desktop/**` 均保持逐字节不变；随发行物预装只改独立部署策略输入。
3. **插件拥有完整垂直切片。** 能力元数据、模型槽、工具、提示词、事件、拦截器、控制面、后台
   生命周期、领域 codec/投影、配置迁移器、页面、设置与转录呈现的实现代码都物理位于插件包，
   不再分散到宿主中央表，也不以 wrapper、re-export 或复制类型的形式留在平台包。
4. **组合根只选择部署策略。** host/CLI 决定启用哪一个发现源、提供哪些主机接缝，不再按插件 id
   编写配置、工具、标志或控制面分支。
5. **app 只实现通用插件容器。** 插件专属页面不再编译进 app；插件 UI 在隔离 realm 中运行，
   通过显式、按插件归属的消息能力访问宿主。
6. **全部现有插件迁移。** 17 个 `topos-plugin-*`、现有 MCP 连接器与消息渠道提供方全部迁移到
   统一协议；迁移结束后删除旧能力块装配路径。
7. **边界可机检。** 用依赖审计、源码扫描和黑盒夹具证明“新增插件不修改平台五包”，而不是靠约定。
8. **同一 app 可部署到网页。** app 不依赖 Tauri 注入或本机插件模块；桌面版连接本地 sidecar，
   网页版连接远程 host。完整 Topos 仍需要 host 运行 agent、文件系统、子进程、MCP 与凭据能力，
   “网页可运行”不冒充“所有能力都塞进浏览器”。

## “零侵入”的精确定义

满足以下条件的新增插件 SHALL 不修改 core、host、app、CLI、desktop：

- 只使用已发布的插件 API 与已有宿主能力；
- 只声明已有贡献原语；
- 不新增协议主版本、不新增操作系统原语、不新增通用 UI 原语；
- 插件自身及其依赖可按统一打包规则交付。

以下变化不是“新增插件”，允许修改平台：

- 新增一种所有插件都可能使用的宿主接缝或安全边界；
- 新增一种通用贡献原语；
- 修改冻结协议的语义；
- 新增此前不存在的原生平台能力。

判据是**平台词汇是否变化**，不是插件是否复杂。一个同时贡献后台服务、页面、十件工具与三个
模型槽的插件，只要都使用既有原语，仍不得修改 core、host、app、CLI、desktop。

## “插件代码不侵入”的精确定义

对 `@topos/core`、`@topos/host`、`@topos/app` 的**整棵包目录**，以下任何一项都算侵入，不因没有直接
import、没有进入生产 bundle 或只存在于测试/构建配置而豁免：

- 具体插件的包名、id、事件名、配置键、模型槽、工具名或用户文案；
- 具体插件的领域类型、codec、投影、reducer、状态机、迁移器、生命周期、后台作业或 RPC；
- 具体插件的页面、组件、hook、store、renderer、路由、命令面板项、设置项或转录解析；
- 对插件包的直接 import、type-only import、dynamic import、re-export、wrapper 或 adapter；
- 把上述代码复制进平台包，或改成只服务一个具体插件的“通用”分支。

`src/`、`test/`、gallery/story、fixture、构建脚本、Vitest alias、类型声明与 package metadata 全部在门禁
范围内。平台包测试只能消费仓外的无业务语义合成夹具；官方插件的契约、gallery 与跨插件验收必须
位于插件包或独立架构验收包，不能借“测试代码不发布”把所有权重新塞回平台包。

三包允许保留的只有**对插件身份和领域语义无知**的设施：core 的 agent/runtime 原语与通用事件信封，
host 的 loader、catalog、作用域注册表和平台接缝，app 的 shell、slot 容器、隔离 surface、消息 broker
与平台 capability handler。四个不带 `toposPlugin` manifest 的公共 API 包也属于平台设施，不是业务插件。
这四包不是洗代码的豁免区：它们与其被平台加载的 manifest-free 代码依赖闭包必须通过同等级 AST、
领域字节、单消费者与删插件构建门禁；插件实现搬进 contract/runtime/ui-api 仍按侵入处理。

新增平台原语必须满足至少一项：它是宿主即使零插件也成立的操作系统/浏览器/agent runtime 职责；
或者已有两个相互独立的真实生产消费者。为了过门禁临时造的 fixture 不算第二消费者。一个只有某个
插件需要、名字改得中性的 handler 仍是插件代码，必须留在插件包并通过已有通用槽运行。

## 核心裁决

### 1. 一种插件形状，两种发现来源

- **bundled**：随 Topos 分发，由构建期生成的插件目录发现；目录记录内容摘要，随发行物受信。
- **installed**：来自 `<TOPOS_HOME>/plugins/`，继续使用现有摘要授信；内容变化后重新确认。

二者加载后得到同一个 `PluginDescriptor` 与同一个 `PluginActivation`。不得用来源决定插件能注册
哪些能力；来源只决定信任、更新与默认启用策略。

### 2. 静态声明与动态注册分开

`package.json#toposPlugin` 只承载加载代码前必须知道的机器事实：入口、协议版本、能力元数据、
依赖、模型槽、声明的贡献、UI 入口和所需原生能力。真正的函数、provider、执行体与生命周期钩子
由运行时入口的 `activate(context)` 注册。

授信卡片只呈现平台可验证的静态事实。插件作者提供的营销文案不得替代贡献声明。

### 3. host 使用通用目录与作用域激活器

host 只保留：发现、依赖拓扑、授信、作用域生命周期、能力注册、通用控制路由、诊断与撤销。
插件专属的 `if (id === ...)`、具名 import、配置拼装和 RPC 方法从 host 删除。

### 4. app 使用隔离 surface，不动态注入主 realm

插件 UI 使用 sandboxed iframe/独立 realm，插件自带完整浏览器产物。app 只渲染通用导航项、
页面容器、设置容器和错误边界，并通过 `postMessage` 能力代理连接宿主。插件 UI 不拿主页面 DOM、
不拿长期凭证、不直接调用控制 WebSocket。

现有“把 `ui/index.js` 直接 `import()` 到主 realm”的路径退役；它无法同时满足权限隔离与零侵入。

### 5. 插件间依赖不进入 core

工作项执行体、连接器提供方等领域能力由拥有它的插件发布**插件间扩展槽**。例如
`@topos/plugin-work` 拥有 work executor 槽，team/subagent/workflow 向该槽贡献实现。
core 只提供通用的服务发布、消费、归属、拓扑与作用域纪律，不认识 `work`、`team`、`wiki` 等名字。

冻结 v1 协议的**字节与事件名**继续兼容，但其 codec、TypeScript 领域类型与投影实现迁回所属插件；
core 只保留通用事件信封与未知事件逃生舱。历史兼容不是 core 永久拥有插件领域的理由。

### 6. 一次迁完，不保留永久双轨

迁移期允许适配器，但每个适配器必须有删除任务和失败测试。最终仓库不得同时存在：

- `CAPABILITY_BLOCKS` 与插件 capability 声明；
- `PLUGIN_SURFACES` 与插件 surface 声明；
- `HOST_PROMPT_DIRS` 中的插件逐项列表与 `addPromptDirectory`；
- `builtinControls` 与插件控制注册；
- 编译期能力块与运行时内核插件两套用户概念。

### 7. app 是网页客户端，host 是可替换部署端点

app 与 host 之间只使用版本化、可鉴权的网络协议；不得从 `window.__TAURI__` 或本机模块取得领域
能力。桌面部署由 Tauri 启动本地 sidecar 并签发短期连接票据；网页部署连接远程 host 服务。

纯浏览器 agent runtime 不在本 change 范围内，也不算第三个组合根。现有 17 个插件都要在 local-host
与 remote-host 两种拓扑验证发现、配置、控制、surface 与能力协商；只有目标 host 实际声明的平台
能力才验收对应 contribution。比如 desktop-pet 的独立原生 companion 在无桌面能力的 remote-host 上
明确 unavailable，而不是要求网页 app 内置替代实现。二者仍都是 `@topos/host` 的部署方式。

## 范围

- 统一插件静态清单、运行时 API、发现源、授信与生命周期。
- 通用 capability、模型槽、控制面、后台服务、插件间扩展槽、诊断与撤销机制。
- app 的隔离 surface 容器、导航/设置贡献与消息代理。
- desktop 壳的通用原生能力代理；插件不得新增具名 Tauri invoke。
- app 的 local-host/remote-host 统一连接层，以及网页部署所需的插件资源隔离与鉴权。
- 迁移全部现有插件与 provider 插件。
- 删除 core/host/app/cli/desktop 对具体插件包和插件 id 的依赖。
- 建立架构门禁、契约测试、变异检验与打包验收。

## 非目标

- 不把插件降为低权限脚本；宿主侧插件仍与运行时同进程、同信任级，授信仍是主闸。
- 不让插件绕过现有沙箱、会话日志、模型可见投影与审批不变量。
- 不允许插件直接拿任意 service locator；能力必须经声明过、带作用域的句柄取得。
- 不要求 CLI 与桌面启用完全相同的插件集合；差异由部署目录与宿主能力协商表达。
- 不在本 change 中新增业务插件。
- 不承诺旧的编译期插件私有入口长期兼容；仓内消费者随迁移一次改完。
- 不承诺完整 agent 运行时纯浏览器化；浏览器不能安全等价提供任意工作区文件、子进程、stdio MCP、
  外部 agent 进程和服务端密钥保管。

## 成功判据

1. `@topos/core`、`@topos/host`、`@topos/app`、`@topos/cli` 与 `topos-desktop` 的整棵包目录中
   不存在任何带 `toposPlugin` manifest 的具体业务插件或 provider 包引用；允许依赖四个不带 manifest
   的稳定平台 API 包 `@topos/plugin-{contract,runtime,node-api,ui-api}`。
2. 上述五个包的源码、测试、gallery、构建配置、alias 与 metadata 中不存在内置插件 id 的枚举表；
   无业务语义的合成夹具必须放在平台五包之外，且不得复用官方插件 id。
3. 新增一个夹具插件，只增加插件包与发行策略输入，能够同时贡献工具、提示词、控制方法、后台
   生命周期和 UI surface；`git diff` 对 core/host/app/cli/desktop 为空。
4. 17 个现有 `topos-plugin-*` 全部通过统一 loader 激活，并通过迁移前后的行为对照用例。
5. 所有现有 connector/channel provider 使用同一 `toposPlugin` 字段，不再靠 host wrapper 临时扩面。
6. 停用或撤销插件会先在 host 权威注册表原子失效其全部句柄，再最终一致地卸载 app surface；
   已开始且无法安全中止的工作必须在 deadline 后进入明确的泄漏或结果未知状态。
7. app 中不再存在把插件 JS 导入主 realm 的路径；插件 UI 无法读取主页面 DOM 与控制面凭证。
8. 打包脚本从生成目录和依赖闭包取插件，不维护第二份插件白名单。
9. 同一份 app 构建可分别连接本地 sidecar 与远程 host；两种拓扑使用同一插件目录、控制协议和
   surface 协议，app 不含按部署拓扑区分的插件逻辑。
10. core 中不再存在**任何 manifest-bearing 插件**的领域 codec、联合类型、闭合枚举、目录字段或
    投影分支，包括但不限于 work/subagent/team/context、`memory.injected`、`artifact.*`、MCP 配置、
    skill/team/image-generation kind 以及 memory/work/skills/workflows/teams/library 路径；历史日志仍由
    所属插件按原事件名字节等价地解码和重放。
11. core、host、app 在所有带 `toposPlugin` manifest 的具体包不可解析、使用空 catalog 时仍能分别
    构建；host 能启动零插件运行时，app 能显示零插件 shell。
12. app/core/host 的迁移后整棵包目录通过领域残留审计：没有 type-only import、re-export、wrapper、
    复制的领域类型/事件名/配置键，也没有只有一个具体插件消费者的伪通用分支。
13. 四个公共插件 API 包及平台实际加载的 manifest-free 代码依赖闭包通过同一残留审计；不能把插件
    逻辑搬到“共享”包后由 core/host/app 间接引入。
14. 平台构建/metadata/staging 可达的 manifest-free 资产闭包同样无插件提示词、schema、文案和模板；
    最终产品中插件字节只存在于精确 `plugin-catalog` payload root，不进入 app/host/desktop artifact。

## 影响

这是一次架构迁移，不是局部重构。它会同时改变插件清单、组合根、控制面、应用 surface、打包与
全部官方插件。代价是迁移面大；收益是之后新增插件回到局部变化，并且“插件”终于成为真实的
部署与所有权边界。

实施必须按 `tasks.md` 的分期逐段建立新路、迁移、切流、删旧路。任何阶段都不得以“稍后迁移”
为由新增第三套事实来源。
