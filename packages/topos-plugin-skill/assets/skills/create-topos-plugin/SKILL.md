---
name: create-topos-plugin
description: 创建、修改或排查 Topos 插件，把运行时能力、控制接口、生命周期、命令行和桌面插槽封装在同一包内，独立安装与卸载。适用于第三方分发和随仓发布的插件；不适用于只编写普通技能或专家资产。
---

# 开发一个独立闭环的 Topos 插件

目标是一个自带实现、配置、界面、测试与发布产物的包。增加插件功能不应要求同时修改 core、host、App、CLI 的业务分支；只有现有通用协议确实表达不了能力时，才单独提出接缝扩展，不能给某个插件增设宿主私有入口。

## 先选择实现与发行方式

- 小型插件可以直接写浏览器兼容的 JavaScript / Node ESM；复杂插件可以用 TypeScript、依赖与构建工具。不是强制零依赖，也不是禁止 SDK import。
- Node 入口和浏览器 UI 入口必须分开。UI 不得引入 Node 模块、运行时桶入口或 App 私有组件；公开类型可用 `import type`。
- 最终交付物必须能在插件目录独立解析。仓库内 TypeScript alias、工作区 symlink 和开发服务器成功都不能证明独立发行可用。浏览器入口打成没有悬空 import 的 ESM bundle；React 插件使用公开 `@topos/ui-extension/react` 适配器。官方构建通过公开 `./shared-runtime` 协议共享 App 提供的 React/ReactDOM/antd，不在每个插件中复制框架；普通依赖仍内联。共享公共库不代表共享 App 私有 Context 或状态，仍通过框架无关服务与 mount 协议通信。
- 随仓官方包和动态包使用同一份定义、相同注册面。官方目录聚合属于发布组合，不是为插件新增功能的宿主硬编码清单；第三方安装不需要修改官方目录。

本技能附带可直接复制的最小模板：[assets/template/package.json](assets/template/package.json)、[assets/template/index.mjs](assets/template/index.mjs)、[assets/template/ui/index.js](assets/template/ui/index.js)。模板提供回显工具、控制接口和调用控制面的导航页面；它使用原生 DOM，因此无需构建。模板不声明第三方目录安装后尚无法发现的顶层 CLI 命令。按需读取并复制模板，再一致地替换包名和功能，勿直接修改安装中的技能模板。

## 在主仓修改、增添或迁移插件

先判断是修改现有能力、新增随仓插件，还是独立分发。不要把三种任务都变成“修改四个宿主包”。

| 场景           | 修改范围与验收                                                                                                                                                                                       |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 修改已有插件   | 在本包内更新 manifest、activate、UI、资源和测试；已有聚合入口不因新增一项业务功能而再改一遍                                                                                                          |
| 新增官方插件   | 新包声明生产依赖和独立发行入口；在 `packages/topos-builtin-plugins/package.json`、`src/catalog.ts` 登记 Node 定义，有 UI 时在 `src/ui.ts` 聚合；目录测试从实际声明推导，不更新宿主插件名单或固定数量 |
| 从宿主迁出能力 | 先列出现有工具、配置、RPC、CLI、后台资源、界面与历史呈现的归属；迁到同一插件后删除旧分支，验证关停和降级，不能让新旧入口同时存活                                                                     |
| 独立动态分发   | 不改官方聚合目录；验证实际安装目录、运行依赖、授信摘要与 UI 资源 URL，顶层 CLI 限制见下文                                                                                                            |

官方聚合包的 `.` 是 Node 目录，`./ui` 是浏览器目录，浏览器不能导入前者。`plugin-entry` 与静态目录复用同一份注册实现；构建、开发 alias 或可复制源码都不是第二条激活路径。桌面打包从 host 的生产依赖图推导包集合，不要另加手工 sidecar 包名单。

已有协议缺口必须先说明消费者需要什么通用能力，再在仓库 OpenSpec change 中留下裁决并接入真实消费方；不能为了一个插件增加宿主私有状态字段、工具名判断或任意 RPC 代理。

以定时任务为完整参考时，在仓库中按职责阅读，而不是复制整包：

| 路径（相对 `packages/topos-plugin-automation/`） | 应参考的边界                                 |
| ------------------------------------------------ | -------------------------------------------- |
| `package.json` 与 `src/plugin-entry.ts`          | 声明与独立 Node 入口，静态/动态共用定义      |
| `src/node/builtin-plugin.ts`                     | 能力、运行贡献、调度生命周期与诊断的统一注册 |
| `src/node/control.ts`                            | 插件自己的管理接口与作用域校验               |
| `src/cli/index.ts`                               | 官方命令入口；参数、结果和退出码归插件       |
| `src/ui/index.tsx`                               | 浏览器入口及导航、路由、呈现注册             |

这些是仓库参考路径，不是安装后假定存在的绝对文件路径。脱离主仓时使用已安装 SDK 的公开类型，不依赖 App 源码。

## 包身份、声明与加载

`package.json.name` 是 canonical owner；控制面命名空间、UI owner、卸载归属都复用它，不能从包名最后一段猜测身份。能力 id、工具名和 CLI 命令名是各自的局部键，不等于 owner。

`toposKernel` 包含 `entry` 和 `registers`。入口、UI、样式与其他资源都指向包内真实相对路径，不含绝对路径、反斜线或 `.` / `..` 段。Node 入口显式导出 `activate(registry)`；UI 入口显式导出 `owner`、`activateUi(registrar)`。顶层副作用不是注册协议。

当前声明栏及对应注册面如下。按实际贡献声明，全部为空会被拒；不要把旧的“只有六种方法、七个栏位”当成协议。

| registers 栏位  | 注册或消费入口                                                    |
| --------------- | ----------------------------------------------------------------- |
| `tools`         | `addToolExtension`，或 `addRuntimeContext` 返回本次运行的工具扩展 |
| `events`        | `addModelVisibleEvent`；需要重建的事实先写会话日志                |
| `interceptors`  | `addRunInterceptor`；声明 `{id, order}`                           |
| `experts`       | `addExpertSource`，由插件提供文本来源                             |
| `ui`            | 唯一的浏览器入口路径，例如 `dist/ui/bundle.js`                    |
| `prompts`       | `addPromptDirectory`；声明 `{id, order, when}`                    |
| `commands`      | `addSlashCommand`，普通输入的 send/insert 模板                    |
| `capabilities`  | `addCapability`，提供 label、description、requires、可选 models   |
| `control`       | `addControlMethod`，声明插件局部方法名                            |
| `cli`           | `addCliCommand`，独立顶层命令及其参数、输出、退出码               |
| `lifecycle`     | `addProcessLifecycle`，进程级后台资源的安装与释放                 |
| `diagnostics`   | `addDiagnostic`，收集、目标、归档与统计贡献                       |
| `services`      | `addScopedService`，按作用域创建与释放的服务                      |
| `runtime`       | `addRuntimeContext`，每次运行装配的配置与扩展                     |
| `presentations` | `addEventPresentation`，CLI 等宿主的通用事件呈现                  |

运行时会检查注册归属、名字冲突与相关声明；这些校验不是对任意 JavaScript 行为的沙箱。仍需核对声明与实际产物，不能向用户的确认卡片漏报贡献。

安装目录为 `<TOPOS_HOME>/plugins/<单层目录>/`，未设 TOPOS_HOME 时采用宿主默认用户目录。带作用域的 npm 包名可以做 owner，但不要用 `plugins/@scope/name/` 的两级嵌套冒充单层插件目录。包内符号链接不能用于逃出摘要范围。

宿主先读清单、计算内容摘要、核对授信，之后才执行入口。修改任何已纳入摘要的文件都可能要求重新批准；不要把开发依赖、缓存或临时文件塞进交付目录。批准失败、资源缺失、能力禁用和等待重启是不同状态，应按真实回执展示。

## 运行时、作用域与生命周期

运行时提供的作用域服务级别是 `process → workspace → session → run`；用户身份和用户配置由 process 提供，不要另造一个没有协议支持的 user 服务级别。短生命周期可依赖长生命周期，反向引用和全局保存会话对象会导致泄漏或跨会话污染。

- `addRuntimeContext({id, contribute({run, config, services})})`：按运行解析插件配置与通用 Adapter，返回 toolExtensions、agentExtensions、extensions、promptFlags 等受支持字段。不要在 App 或 host 新增“如果是我的插件”的分支，也不要直接改写别的插件配置。
- `addScopedService({key, scope, dependencies?, create(context, resolver), dispose?})`：服务按声明作用域惰性创建；通过 resolver.resolve 取得依赖，监听器等用 resolver.onDispose 注册。不要把 workspace/session/run 的可变缓存做成模块单例。
- `addProcessLifecycle({id, install({process, adapters})})`：调度循环、文件监听、订阅在这里安装，返回释放函数或 `{dispose}`，可以异步。定时任务应拥有自己的调度、存储与运行结果追踪，宿主只提供通用提交、时间、锁等 Adapter。
- 清理必须停止后续调度、等待已启动工作安全收尾、释放订阅；处理安装中途失败、重复释放、异步迟到结果、撤权和进程退出。不要仅从注册表删名字而留下后台任务。
- `addControlMethod({name, run(context, params)})` 的 name 是局部名，线上方法为 `${owner}.${name}`。读取工作区/会话时显式传作用域标识并在插件侧验证，不能靠宿主“当前选择”推测用户指的是哪一个。
- `addCliCommand({name, summary, help?, run(context)})` 处理 argv，使用 io.out/io.err 输出并返回退出码。进程/工作区通过 services.openProcess/openWorkspace 获取，finally 释放；不要自己具体化存储、路径、模型 transport 等组合根接缝。

CLI 的 `help` 是结构化行：`{kind:'command', args, description}`、`{kind:'option', syntax, description}`、`{kind:'note', text}`。`args` 不包含 `topos` 与顶层命令名；插件不自行补空格对齐。宿主按终端显示宽度排版，默认最多 78 列，更窄终端自动折行，长用法与描述分行且保持续行缩进。非空 `help` 优先于旧 `usage`，没有两者才用 `summary`。旧预排版 `usage` 仍兼容，但不另打印一份重复摘要。

能力的 `envKey` 只用于布尔开关；参数配置使用 `environment: [{key, description, notes?}]`，不能把团队名称或窗口大小当作开关。关闭后的连带影响从真实 `requires` 图计算；插件负责配置含义与补充说明，不在 CLI 写官方插件专属分支。

诊断以 `addDiagnostic({id, collect?, statistics?, targets?, archive?})` 注册。`collect` 返回原始事实对象，并可附加 `presentation: {label, summary, detail?}`；机器读取和归档仍使用原始字段。三个文本字段上限分别为 160、1024、4096 字符，名称保持单行，摘要和详情的自然换行会折成空格；空白、其他控制字符、超长内容与访问器仍不接受。坏详情只省略详情，保留有效名称与摘要；呈现缺失或摘要无效时，CLI/App 的兜底文字显示精确归属，不输出原始 JSON。列表按名称排序，同名再按归属键排序。仅统计或归档贡献不声明 `collect`，不能用一个无内容的标题伪造诊断项。

`addSlashCommand` 的输入模板不是 `addCliCommand` 的替代品；前者用于会话输入，后者是无需进入会话的顶层命令。也不要把 CLI 文件 import 到浏览器入口。

需要向已有桌面会话提交后续请求时，UI 先调用本插件控制方法，由 Node 侧使用 `adapters.host.agentHost.submitToSession(workspaceId, sessionId, text, sandboxMode, modelProfileId?)`。两个作用域标识都必须来自原请求；该端口将 workspaceId 带入排队输入，并在恢复、排队和执行前校验缓存归属。仅检查某工作区的日志后调用旧 `submit(sessionId, ...)` 不够：重启或切换工作区后，同名会话可能属于别处。宿主缺少新端口时明示不支持，不回退到无工作区入口，也不以“当前选中工作区”补值。权限模式由功能明确决定；普通界面选择提交不能借机升级权限。此端口属于 Node Adapter，不是浏览器 `UiServices` 的直接方法。

**当前发行边界**：顶层 CLI 路由只加载官方 catalog 的贡献，不扫描第三方插件目录。动态目录插件当前可贡献会话斜杠命令，但不能承诺安装后直接出现 `topos <自定义命令>`。上文 `addCliCommand` 是官方 catalog 的开发协议，不是第三方动态 CLI 已落地的证明；在注册表中直接调用 command.run 也不等于真实 CLI 发现与执行。

工具需验证 unknown 输入，业务失败返回 `{ok:false, output, code?}`；成功返回可解释的真实结果。全文溢出策略由运行时负责，不自行截断。进度与事件出口可缺席，按可选服务处理。

模型可见的正文必须能从会话日志重建：先写事实，再投影；模型历史投影只能搬运事件里已有字符串，不能临时加标题或拼正文。UI 的展示投影与模型历史投影不是同一层。

工具通知不等于持久化屏障：`tool.finished` 以及中止时的 `run.finished` 都可能早于批次结果落盘。依赖工具结果的 UI 应检查日志调用/结果是否配对，仍有 pending 时条件补读，配对后停止；卸载清理定时器、订阅并忽略迟到响应。根据实际负载选择退避策略，并明确说明异常结果永不落账时是否继续等待；不要用固定睡眠或单次通知推断成功。

提示词属于持续进入模型请求的策略，不是工具目录的另一份抄本。动态插件的提示词 id 使用净化 owner 前缀，when 使用对应 `plugin.<净化owner>`；提示词 order 在 50–89，动态插件拦截器 order 至少 100。随仓定义若有显式能力 flag，以该定义和校验协议为准，不复制另一个插件的特权声明。

工作区运行装配按插件 owner 隔离无效提示词：frontmatter、id、重复定义或渲染错误会排除该 owner 的全部提示词目录，保留健康贡献，并将 `PLUGIN_PROMPT_ISOLATED` 通知写入会话日志。修正文件并触发重新加载后可恢复；核心/宿主提示词错误仍严格失败。该机制不撤销插件的工具或生命周期，也不是任意插件故障隔离。直接使用底层 `createPromptSource` 默认仍是严格模式。

## 跨插件只读目录

控制方法只有显式声明 `catalog: '目录组'` 才参与通用目录查询。App 使用 `services.catalog.query(group, params)`，宿主对应 `plugin.catalog`，返回 `[{owner, items}]`；items 的数据契约由提供者定义。

消费者保留返回的 owner，不把它猜成某个官方包，也不借目录调用任意写操作。工作区目录在 workspaceId 缺失时不请求，会话读取在 sessionId 为 null、undefined 或空串时不请求；用户级技能等不依赖工作区的目录仍可用。有效作用域下的真实错误必须继续反馈，不能全部 catch 成空数组。

写操作使用当前 owner 的 `services.control.call`；该代理只允许严格 owner 前缀。跨插件导航用 navigation.openOwner/openReference 等通用端口，跨插件读取使用显式 catalog，不注入 AppState、私有 hook 或任意 RPC bridge。

## App 的 13 个插槽

贡献 id 采用 `${owner}:${localId}`；路由 key 采用 `plugin:${owner}:${localId}`。列表按 order 与稳定登记顺序排列，keyed 座位冲突要失败并诊断，不能悄悄覆盖其他 owner。

| slot                  | 贡献内容与使用边界                                               |
| --------------------- | ---------------------------------------------------------------- |
| `markdown.fence`      | 小写语言 key 与围栏 mount；解析器提供原文和可用会话身份          |
| `transcript.row`      | 事件 key、受限 project 和行 mount；只写自己 owner 的投影行       |
| `transcript.tool`     | 工具 key 与工具详情 mount                                        |
| `transcript.turnTail` | 每轮尾部内容；读取只读 rows/run/session/workspace 摘要           |
| `transcript.aside`    | activity 区域或 sidepanel；后者可提供 launcher 与通用 panel 开关 |
| `panes.tab`           | 页签 label、图标与内容 mount                                     |
| `panes.action`        | target 页签/区域的动作入口                                       |
| `panes.route`         | 独立路由 key、title、mount                                       |
| `nav.item`            | 导航 label、route 与插件自带图标                                 |
| `composer.plus`       | 加号菜单；可贡献异步 commands 与 execute，placement 可仅用于命令 |
| `composer.action`     | 输入区 toolbar/selection 位置的小组件                            |
| `mention.source`      | 引用 key、query、open；可提供历史引用 parseLegacy                |
| `settings.section`    | 设置区 label、description 与 mount                               |

只挂需要的座位，不为了覆盖表格把同一组件挂十三次。可选 scope 为 root、session-maybe、session，按是否需要真实会话选择；缺少 scope 输入不能用类型断言假装它存在。

`markdown.fence` 的 `key` 是非空小写语言标识，同一语言只能有一个 owner。挂载输入 `UiMarkdownFenceInput` 为 `{code, language, live, workspaceId?, sessionId?}`；code 由 Markdown 解析器提供且可含末尾换行，不要用正则分割整段 Markdown 或监听宿主 DOM。提交会话动作时声明 `scope: 'session'` 并验证身份；live 期间不接受有外部效果的操作。增量输入复用实例，定稿切树可能重挂，需保留的状态自行按作用域与文档身份维护。未注册或禁用/撤销的语言恢复普通代码块，mount/update 失败时宿主清理并回退源码；非法描述也要由插件提供可读降级。

mount 接收 `(container, input, {owner, services, onDispose})`，仅操作自己的容器；返回 `{update(input), dispose()}`。update 应复用原 UI 根，保留表单与折叠状态；dispose 清 DOM、监听、订阅，异步结果不能在卸载后回写。中途可能抛错的安装资源提前登记 onDispose。React 使用 SDK 公开适配器，不能依赖另一个 root 的 Context 自动继承。

使用 Ant Design 的 UI 应从可选入口 `@topos/ui-extension/antd` 导入 `createUiAntdRoot`，以 `createUiAntdRoot(container, context.services.appearance)` 挂载；该适配器在自己的根中建立主题 Provider、订阅外观变化并随卸载释放。共享 React 不代表共享 Provider，不能仅靠外层 App 的暗色配置。

UI 模块可导出 `connect(services)` 安装不依赖开页的同步逻辑，并返回释放函数；配置通知需在 `configurationNamespaces` 显式声明后使用 configuration.subscribe，只订阅信号，值重新由 canonical 控制方法读取。

`presentation` 是浏览器安全的数据清单，可给 tools/toolPatterns、assignees、事件与 replay 提供标签、图标、输出方式和受限摘要表达式；不要重新在 App 建工具闭表。复杂转录投影使用 owner 隔离的 extension payload，关联去重使用通用 displayIdentity/references/activity。卸载或失败时保留 L0 原始事件、文本或通用工具降级，不让日志依赖某段 UI 永久在场。

自定义图标在同一清单声明 `icons: {'<owner>:<localId>': {paths: ['M 2 2 L 22 22']}}`，呈现的 `icon` 引用完整键。固定 24×24 视框并继承 `currentColor`，不传 React 函数、SVG/XML、HTML、脚本、CSS 或 URL。每批最多 64 枚，每枚最多 32 段路径，单段最多 4096 字符、每枚总长最多 16384，数值必须有限且绝对值不超过 1000000。命名空间和路径格式受校验，悬空/跨 owner 引用与冲突原子拒绝；撤销和重装随 owner 生命周期。既有字符串图标 token 仍兼容，未知 token 告警且仅回退图标，不丢弃合法色调。无需修改 App 的 Lucide 导入表。

宿主提供的文本编辑、Markdown、消息编辑、头像、文件选择、导航等服务都是可选端口；缺席时明示不可用或提供安全降级。不要复制一整套宿主编辑器，也不要给插件传私有状态树。App 的授权、用户/模型配置与诊断恢复面刻意保留在壳中，不属于可禁用插件。

本地编辑与向模型提交是不同能力；只缺提交服务时，保留安全的本地操作、禁用发送并说明原因，不假装提交成功。键盘快捷提交只复用当前可见、可用的模型动作按钮，不能按原始描述中的顺序触发隐藏页签或折叠区域里的动作，也不能误触测验、排序等本地按钮。兼容声明只覆盖实际支持的数据格式和宿主端口，不将语言别名或静态注册成功写成与参考项目或旧宿主完全等价。

## 浏览器发行与信任边界

`registers.ui` 声明唯一入口，不是强制只能叫 ui/index.js。模块可以导出 styles 列出同包 CSS，宿主加载并随卸载释放。未声明或不存在的 UI 与真实加载故障要区分；异步失败应诊断、清理并保留通用降级。

动态资源 URL 会把包内路径编码成一段，不能假设源码里的相对 import 在发布 URL 下仍解析正确。用实际插件资源 URL 测最终 bundle 和样式。仓库工具 `tools/build-plugin-ui.mjs` 展示了官方共享依赖桥接、其余依赖内联与资源拷贝方式，并拒绝悬空的外部 import；独立项目需要等价构建流程，不依赖主仓相对路径。

共享入口限于 `react`、`react/jsx-runtime`、`react/jsx-dev-runtime`、`react-dom`、`react-dom/client`、`antd`。构建器记录安装的精确版本、共享 ABI 和实际使用的公开导出，App 在插件求值前安装同一份公共库；内部深路径和绕过桥接偷偷内联框架会被拒绝。目标 App 版本不兼容或缺少导出时，仅该插件 UI 加载失败：应按目标 App 的依赖版本重新构建，不能静默打入第二份框架。旧自包含产物仍兼容加载，原生 DOM 模板不需要这些共享依赖。官方目录直接聚合每个 UI 模块的标准 `owner`、`activateUi` 与可选字段，不为定时任务另造包装。

Node 插件与运行时同进程、同信任级；浏览器 UI 与 App 同 realm。注册表和 owner-bound 服务是 API 纪律，不是 sandbox。插件可以执行任意同权限代码，授信针对内容摘要，CSP 也不能代替代码隔离。不要声称“关掉一个 RPC 代理就隔离了插件”。

能力开关影响之后的运行装配；已经开始的运行保持其快照。UI 的座位、呈现、connect 随 owner 禁用一同释放，重新加载不能丢失已保存的禁用意图。进程级后台安装在能力关闭时仍可能驻留，业务每次调度、提交或执行前都必须查询 `adapters.enabled`，不能只在安装时读一次；能力关闭不等于撤权。已有 process/scoped 安装快照不能任意热补，某些新增或撤销需要重启；以 `restartRequired` 和 loaded 的真实回执为准，不能把“已批准”写成“已运行”。撤权先封住新调用与注册，再释放 owner 资源；ESM 顶层代码和外部副作用不能当作已经物理卸载。

## 交付验证

1. 使用清单解析器及真实注册表验证声明、owner、命名空间和冲突；模板测试应执行代码，不只匹配文档标题。
2. 对功能跑 Red → Green → Refactor → Wire。实际调用所贡献的工具、控制方法和 UI 入口，检查真实效果与失败回执；只有官方 catalog 的 CLI 贡献才验证顶层命令，动态插件验证其会话斜杠入口，不用手调注册函数冒充 CLI Wire。
3. 测空工作区/空会话、切换作用域、迟到响应、冲突、禁用后重装、重复清理。定时任务额外验证无重叠轮次、单实例锁、结果落账和停机等待。
   宿主门禁使用合成贡献验证新增/移除，不假定每个插件都有工具；官方工具声明与 UI 呈现对账属于发行目录。自带图标、仅提示词插件、直接工具扩展都应在不改宿主测试名单的条件下成立。
4. 构建发布目录后脱离主仓安装，验证无工作区 alias、未声明依赖、符号链接或悬空 CSS。TypeScript 构建使用 noEmitOnError，失败不能向依赖源码吐出 JS 副产物。
5. 真走发现→批准→必要时重启→调用→禁用/撤权/删除，确认实际提供的工具、控制、目录、命令、UI 与后台资源的归属和清理一致。保留未知/缺席 UI 的 L0 降级。
6. 跑适用的 typecheck、lint、测试和覆盖率；至少改坏一个关键分支确认用例变红，再逐字节恢复。报告实际证据，不用开发服务器可见替代独立发行验证。

仓库内可从以下命令开始；新增插件仍须运行自己的包级测试，并为其真实功能补 Wire 用例，不能只跑通用目录测试：

```bash
pnpm build
pnpm --filter @topos/plugin-skill exec vitest run test/ui/create-plugin-guide.test.ts
pnpm --filter @topos/builtin-plugins test
pnpm --filter @topos/app exec vitest run test/plugin-bundle-installation.test.ts
pnpm typecheck
pnpm lint
pnpm test:coverage
```

`builtin-plugins` 的发行测试真实加载官方 Node 入口，UI 构建测试则使用 fixture 验证打包器。App 的 `plugin-bundle-installation.test.ts` 验证官方目录中 UI bundle 的真实动态装载与撤销。最小模板测试验证工具、控制调用与挂载卸载，但不能替代实际宿主中的发现、批准、重启和执行链路。交付时同步插件开发说明与受影响的 README，不把业务包迁移后已不存在的 `src/` 路径留给下一位开发者。

兼容验证应覆盖真实生产依赖的 named/default/namespace 导入、多个插件共享函数身份、版本失败后健康插件继续加载、主题订阅与卸载。共享库和提示词 owner 隔离都不是进程或浏览器沙箱，不要扩大其保证范围。

在主仓工作时，协议参考 `@topos/core` 的公开插件类型和 `@topos/ui-extension` 的公开类型；定时任务可参考 `@topos/plugin-automation` 的 Node 生命周期、控制、CLI 和独立 UI 入口。不要回到旧“编译期能力块另走一条宿主装配线路”的做法。
