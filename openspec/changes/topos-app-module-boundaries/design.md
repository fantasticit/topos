# topos-app 模块归属与依赖分层方案

状态：已按用户授权实施；验收记录见 tasks.md。
基线：d7341b38bbdbe68b194721ec01800a1599c1e796。

## 1. 结论与问题证据

采用“按功能模块聚合，模块内分离模型、应用编排、数据适配和界面”的结构。顶层另设应用装配、平台适配和通用基础。保留 React、antd、现有 reducer 与宿主协议，先明确归属和依赖，再考虑是否需要更换状态工具。

当前并非完全没有设计：已有 RPC/bridge、命令函数、纯 reducer、hooks 和展示组件，也已有按需加载、掉线重连与历史重放的行为保护。问题是这些边界没有成为目录和静态约束，后续新增功能不断依赖几个中心文件。

本次通过 TypeScript AST 检查根目录 TS/TSX 的静态 import/export；类型依赖与运行时依赖分别计数，不包含动态加载和 CSS 图，不能据此宣称不存在其他环。

| 观察                          |                                         基线 | 说明                                                          |
| ----------------------------- | -------------------------------------------: | ------------------------------------------------------------- |
| src 文件数                    |                                          337 | 其中 336 个直接放在 src 根目录，另 1 个是 assets 图片         |
| 根目录 TS/TSX 文件            |                                          273 | 包括声明文件                                                  |
| App.tsx                       | 653 个物理行、52 条导入声明、32 处 useX 调用 | 物理行含注释，不等于 ESLint 有效行，不据此判定违反 500 行门禁 |
| ShellProps                    |                                54 个顶层成员 | 布局容器拿着模型、记忆、诊断、团队、连接器等多类能力          |
| live-state.ts                 |                              44 个直接引用方 | 数据类型、信封转出、各功能状态和 reducer 混在一起             |
| host-bridge.ts / app-state.ts |                         40 / 34 个直接引用方 | 包含 type-only 引用，数量不是运行成本测量                     |
| 静态依赖强连通分量            |                                         4 组 | 包含类型边；排除类型边后剩 1 组运行时循环                     |

明确的运行时环：AppSidebar.tsx 导入 SidebarSessionRow.tsx，后者又从 AppSidebar.tsx 导入 SessionStatus。应把状态展示组件放到明确的归属模块，而非让子组件从父组件取实现。

另三组含类型边的环：appearance/theme-tokens；transcript-model 及 6 个相关模块；host-bridge/live-state/library-live/kernel-plugin-commands/plugin-slash-commands。不能把这些都说成运行时循环，但它们暴露了契约归属不清。

还存在可直接定位的边界倒置：host-bridge 从 live-state 取得解析器，而 live-state 只是再从 client-envelope 转出。传输层因此依赖聚合状态入口；协议解析本应独立。

## 2. 目标结构

```text
src/
  main.tsx                         # 启动入口
  index.ts                         # 维持当前包公开导出
  assets/
  types/                           # 环境和 CSS module 声明
  app/
    App.tsx                        # 前端装配入口
    bootstrap/                     # 初始加载、重连后的重新装配
    routing/                       # 路由、工作区/会话选择、导航协调
    shell/                         # 窗口布局、侧栏容器、页面插槽
    composition/                   # 服务创建、功能容器和跨功能流程
    onboarding/                    # 跨工作区/模型的首次配置流程
  features/
    conversation/                  # 会话操作、输入、转录、队列、请求与活动
    workspaces/                    # 工作区清单与文件
    library/                       # 产物检索、说明、预览与取回
    automation/                    # 定时任务
    models/                        # 模型与渠道配置、选择
    capabilities/                  # 内置能力与内核插件管理
    skill-catalog/                  # 技能和专家目录、召唤选择能力
    mcp/                           # MCP 配置
    connectors/                    # 连接器配置
    memory/                        # 记忆管理
    diagnostics/                   # 诊断与运行检查
    preferences/                   # 外观、通知、快捷键偏好
  platform/
    host/                          # RPC、双通道连接、端点、信封解析、重连
      contracts/                   # 线上的客户端信封契约；不放 feature 状态
    desktop/                       # 原生窗口、文件选择、系统通知适配
    browser/                       # localStorage 等浏览器设施适配
  shared/
    ui/                            # 无功能语义的通用界面原语
    theme/                         # token、antd 映射、全局样式
    lib/                           # 不带功能语义的小型纯函数
```

这些目录是源码依赖边界，不创建新的 workspace 包。`app` 的“装配”指 React 客户端内部的装配，不能把它误称为新增运行时组合根；core 接缝的组合根仍只有 cli 和 host。

conversation 内部按 composer、transcript、queue、requests、activity 等子模块组织。转录、工作项完整投影和运行台账继续保持各自的数据模型，不因同属一个功能目录而合并成一份数据。三个模块回答的问题不同。

不要把全部设置功能塞成一个巨大的 settings feature。设置页是 app 中对 models/memory/diagnostics/preferences 等功能的组合。capabilities、MCP、连接器、技能目录也分别保留所有者，避免复制一个更大的 AppPanes。

## 3. 每个功能内部的分工

以 automation 为例；只有实际需要时才创建子目录，不要求每个功能凑齐模板。

```text
features/automation/
  index.ts                         # 对其他模块开放的 UI、类型与应用接口
  model/
    task.ts                        # 客户端模型
    draft.ts                       # 草稿、表单转换、校验等纯逻辑
    state.ts                       # 状态与纯 reducer
    ports.ts                       # 用例需要的类型化服务接口
  application/
    use-automation.ts              # 加载、保存、失败、状态更新的编排
  data/
    automation-client.ts           # RPC 参数、响应解析和模型转换
    index.ts                       # 仅供 app/composition 使用的适配工厂入口
  ui/
    AutomationPage.tsx
    AutomationEditor.tsx
    automation-editor.module.css
```

依赖规则：ui → application/model；application → model；data → model/platform/host；app/composition 创建 data 适配器并注入 application 使用的服务接口。feature 内部导入具体模块，不从自己的 index 桶文件绕回。

model 不导入 React、antd、DOM、网络或 native API。application 可以使用 React hooks，但通过类型化服务执行操作，不直接操作 WebSocket、Tauri 全局对象或 localStorage。data 不导入组件、hooks、全局 LiveState 或 AppAction。

使用已有命令函数实现服务，不为每个函数新增 class/interface/repository 三件套。接口只在确有替换、测试或作用域隔离价值的边界设立。薄功能可以只有 model.ts、client.ts、Panel.tsx 和样式。

## 4. 顶层依赖规则

| 所属层   | 允许依赖                                              | 禁止依赖                                     |
| -------- | ----------------------------------------------------- | -------------------------------------------- |
| app      | 各 feature 的公开入口、适配工厂入口、platform、shared | feature 深层私有文件                         |
| features | 自己的模块、shared；data 可访问 platform              | app；默认禁止兄弟 feature 导入，包括类型导入 |
| platform | 同层底层设施、纯 shared/lib、已批准的浏览器安全包入口 | feature、AppState、LiveState、React 页面     |
| shared   | 更低层 shared 模块、React/antd 等必要 UI 库           | app、features、platform、原生宿主接口        |

跨功能协作在 app/composition 完成。例如“从专家目录发起一个新任务”同时涉及目录和会话，应由这个层编排创建会话、召唤与填入草稿，不能让 skill-catalog 直接 import conversation 的内部 hook。

定时任务编辑器需要模型、工作区、技能候选时，由组合容器读取各功能的公开数据，再映射成 automation 自己声明的最小输入形状。不要为了共享一个列表类型，把所有 DTO 再集中进 shared/types.ts。

如果未来确实出现稳定、不可避免的 feature 间依赖，必须单独列明公开接口、依赖方向和所有权，且无环；不能以“type-only”为理由绕过归属。多数跨功能流程应当能用数据与回调注入解决。

### 已登记的 feature 间依赖

| 依赖方            | 被依赖方          | 公开接口                                                   | 理由                                                                                                                    |
| ----------------- | ----------------- | ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `command-palette` | `conversation`    | `UiSession`、`SESSION_PHASE_LABELS`、`relativeSessionTime` | 面板列的就是任务列表那批数据；状态措辞与时间写法各只许有一份                                                            |
| `command-palette` | `preferences`     | `AppShortcuts`、`shortcutMatches`、`shortcutLabel`         | 面板显示当前键位并认自己的那条绑定；改键仍只在「设置 → 快捷键」                                                         |
| `external-agent`  | `skill-catalog`   | `SummonChip`、`SummonPort`                                 | 绑定外部运行时那一坞也要说得出「这一段带着谁」；显示名的取法与主输入区必须同源（`topos-summoned-external-composer` D2） |
| `launchpad`       | `mention-sources` | `CandidateImageRef`（`model/index.ts`）                    | `/` 清单复用插件候选的图像引用形状；来源与读取行为仍由 `mention-sources` 持有，依赖方向单向。                           |

方向单向，无环。面板不反向被任何 feature 依赖：它的每一个动作都以 `PaletteAction`
交给 `app/composition/WorkspacePalette.tsx` 去翻译，因此 `features/` 里没有一处引用它
（裁决见 `openspec/changes/topos-command-palette/design.md` 的 D6 与 D11）。

保持当前包级浏览器安全白名单；目录分层不授予 import @topos/host、@topos/cli 或 core 根入口的权限。协议 v1、会话日志和运行时权限语义不因本次重构变更。

## 5. 状态和副作用的所有权

| 状态/资源                             | 所有者与生命周期              | 迁移约束                                           |
| ------------------------------------- | ----------------------------- | -------------------------------------------------- |
| 端点、RPC、双 WS、重连                | platform 实现，app 创建和释放 | 一份连接；保留票据、掉线结算、重连和注入桥测试路径 |
| 路由、选择中的工作区/会话、全局布局   | app                           | 只存导航和选择，不存所有功能的业务数据             |
| 工作区清单与文件列表                  | workspaces                    | 工作区切换使旧请求失效，不让旧响应覆盖新工作区     |
| 会话清单、队列、审批、转录、运行台账  | conversation                  | 按会话/运行分键；后台会话运行时不能因切页清空状态  |
| 模型、插件、MCP、记忆、定时任务等快照 | 对应 feature                  | 保留既有作用域和按需加载语义                       |
| 输入草稿、附件、选中的技能/专家       | conversation/composer         | 切页、失败重试与队列编辑保持既有行为               |
| 外观、通知和快捷键设置                | preferences                   | 持久化经既有宿主/浏览器适配；全局主题不靠页面存活  |
| 弹窗开关、局部展开、悬停              | 最近的 UI 所有者              | 不提升成全局状态                                   |

先把 live-state 中的类型和子 reducer 移回所属功能，再让 app 保留一个薄的根 reducer，按一次事件原子更新相关切片。不要同时迁移为十几个独立 store：同一帧对 transcript、workTrees、runs 和请求状态的更新若变成多次独立通知，会引入中间不一致状态。

订阅和 reducer 拆分是两件事。本次保留当前更新时序；后续有性能证据时再引入按切片订阅。不能声称仅换目录就解决了重渲染。

桥只负责解析和发出信封，不决定页面路由或更新业务切片。app 将一份事件流送入现有折叠流程；功能内部继续保持 seq 去重、历史/直播边界和协议逃生舱行为。

依赖注入 Context 只放生命周期稳定的服务引用。动态数据放功能所有的状态或明确 props，不建立一个携带所有状态的 AppContext 来替换 54 个 props。

## 6. 优先迁移的现有文件

| 当前文件/家族                                                       | 目标                                        | 必须一起处理的责任                                            |
| ------------------------------------------------------------------- | ------------------------------------------- | ------------------------------------------------------------- |
| host-bridge、host-watch、host-endpoint、rpc-client、client-envelope | platform/host                               | bridge 直接使用独立信封契约，取消绕 live-state 的协议转出依赖 |
| use-host、bootstrapHost 的装配逻辑                                  | app/bootstrap                               | 平台连接与初始业务加载分离                                    |
| App、AppShell、nav、app-flows                                       | app                                         | 页面容器承担功能接线，Shell 只接布局插槽和导航属性            |
| AppSidebar、SidebarSessionRow、SessionStatus                        | app/shell + conversation 的公开会话展示组件 | 子组件不再反向导入父组件；跨功能数据在容器投影                |
| AppComposer、Composer*、attachments、mention*、slash*               | conversation/composer                       | 模型输入、附件、召唤、队列编辑的边界保持一致                  |
| AppTranscript、transcript-_、Process_、RequestCard                  | conversation/transcript、requests           | 行类型独立；折叠器不通过组件取得类型                          |
| ActiveDock、team-activity*、work-tree、run-ledger                   | conversation/activity 和相应 model          | 完整工作树、转录、运行台账分别保留                            |
| Automation*、automation-*、use-automation                           | automation                                  | 模型/数据/应用/UI 一起迁，不只搬组件                          |
| AppLibrary、AssetPreview、library-*                                 | library                                     | 预览 UI 与取回适配分离；产物归属保持                          |
| ModelCenter、model-*                                                | models                                      | 类型、解析和命令从 live-state/host-commands 拆回              |
| Capability*、KernelPlugin*                                          | capabilities                                | 信任、启用状态与模型绑定责任保持                              |
| Connector*、connector-_；Mcp_、mcp-*                                | connectors；mcp                             | 各自独立完整模块                                              |
| ThemeCenter、GeneralCenter、AppShortcutSettings、偏好 hooks         | preferences                                 | 渲染需要的 token 和主题基础留 shared/theme                    |
| cx、AppOverlay、EmptyState 等                                       | shared（逐个审查）                          | 带 feature 数据/导航语义的组件不得只因多处使用就放 shared     |
| host-commands、host-parse、live-state                               | 按责任拆入上述目录                          | 不把原大文件整体搬成 platform 的另一个大文件                  |

每个 CSS module 跟随拥有它的组件或功能；共享主题和 antd 全局规则进入 shared/theme，维持入口导入顺序。组件迁移时不调整文案、样式、DOM 结构或交互。

保留 src/index.ts 当前对外导出名字；内部测试和源码改为新路径。若必须保留过渡转出，只允许在有明确消费者的边界，登记删除步骤；不能每个旧文件都留一层永久兼容壳。

## 7. 迁移顺序

用户已授权连续实施并统一提交 PR。本 change 在同一专属 worktree 完成这项重构，以下步骤作为同一任务的实施顺序；不把中间目录状态单独交付。

1. **记录基线与建立边界检查。** 保存文件归属、现有循环和跨层边；扫描应覆盖 TS/TSX、alias、静态导入/转出及字面量动态 import，type/runtime 分开报告。新模块硬约束，遗留边按具体文件和边建立只减不增的清单，禁止整个目录豁免。用故意反向导入的夹具证明检查会红。
2. **拆独立契约并迁移平台/通用基础。** 优先处理 client-envelope、RPC、host bridge；解除 bridge → live-state。主题基础先拆类型归属再迁移，避免把现有环搬过去。同步修复侧栏父子循环。
3. **以 automation 作完整试点。** 它已有 draft、view、commands、hook、编辑器和行为测试，适合验证完整功能纵切。跨模型/工作区/技能/连接器的输入由 app 组合容器注入。试点验收后冻结边界规则。
4. **迁移管理功能。** 分批迁移 models、memory、diagnostics、MCP、connectors、capabilities、skill-catalog、preferences；按功能分 PR。设置页只组合公开页面入口。
5. **迁移 conversation 与 library。** 先抽转录行类型和纯模型，再迁事件折叠与会话命令，再迁 composer/transcript/activity；最后迁移连接和根状态装配。保留一帧一次原子更新，不顺手更换状态库。
6. **收缩 App 与完成退役。** App 只安装 providers、启动客户端生命周期并渲染壳；Shell 只布局。移除大 ShellProps、旧文件兼容层、无消费者的转出和遗留依赖豁免。

纯移动与逻辑拆分分开提交，便于看清 rename 与行为变化；必须同一 PR 完成对应生产引用和旧路径退役。第一轮不引入懒加载优化、状态库迁移或 UI 重设计，这些需要各自的行为和性能证据。

## 8. 测试与验收

- test 镜像新 src 目录；跨模块真实流程放 test/integration，架构断言放 test/package。继续使用 @/ 别名，避免测试跨包相对导入。
- 移动文件时同步生产引用、测试、gallery、HTML 入口、全局 CSS 导入、Vitest/Vite 别名、源码审计读取路径、tools/affected-test-targets.mjs 及其回归用例。特别检查改名是否使精确推送测试映射漏项或误触发全包覆盖率。
- 本 change 自己在 app 包内新立 test/package/module-boundaries.test.ts；不让其他包测试跨目录扫描 app。
- 行为不变验收：启动与掉线重连、工作区切换期间的迟到响应、会话 attach/gap/去重、队列编辑与取消、人工请求应答、历史重放与运行产物归属、设置保存失败、按需加载、浏览器降级、快捷键对话框让位。
- 架构门禁使用反向导入/循环夹具验证，不能只写“目录存在”。有行为拆分的模块做定向变异，不能只靠“函数被调用”和自比较断言。
- 每个小步骤先跑受影响功能及调用方测试；跨根状态/协议入口的步骤跑 app 全量。最终合入前跑全仓 lint/typecheck/test:coverage，构建 app，并验证桌面打包和真实 sidecar/浏览器流程。沿用当时基线阈值，不降低门槛。
- 本方案审查的是源码边界，没有运行新一轮产品测试；前一项任务的测试结果不充当未来重构完成的证据。

最终结构判据：

1. src 根只保留启动/公开入口及必要声明，业务文件都有功能所有者。
2. platform/shared 对 feature/app 的导入为 0；model 对 React、UI、宿主设施的导入为 0。
3. 默认跨 feature 私有导入为 0；已批准跨 feature 公开依赖明确且无环。
4. TS 静态运行时循环为 0；同一扫描口径下含类型边循环也清零。
5. Shell 不再接收整体 AppState、整体 LiveState 和全能力操作表；只接导航、布局、状态提示和内容插槽。换成一个同样庞大的 viewModel 对象不算达标。
6. 新增一个管理功能，只需增加该功能模块及 app 的路由/装配登记，不修改通用 bridge、根信封解析器、无关功能类型或壳的业务 props。
7. 所有迁移测试在新路径上真正执行，生产引用可追踪，旧实现已退役。

## 9. 方案取舍

不选顶层 components/hooks/utils/services 分类：一个功能修改仍横跨全仓，而且分类本身无法约束领域依赖。

不直接引入完整多层框架或大量 entities：现有 core/protocol 已经拥有运行时概念；前端只需要自己的投影、交互状态与客户端适配。再复制一套领域模型会增加契约漂移。

不采用全局事件总线掩盖功能互调：跨功能流程应由显式的 app 编排和类型化接口表达，调用链必须可以静态追踪。

也不立即拆成多个 npm 包：当前痛点是单包内部职责边界。先用目录和门禁兑现边界，再基于实际复用需求决定包拆分。

## 10. 决策来源

继承 topos-core-foundation/design.md 的作用域、持久事实和组合根约束；继承 topos-desktop-client/design.md 的 app/host/desktop 分工及客户端投影职责。该历史文档中的旧组件库和守护进程细节存在后续修订，本方案不以旧描述覆盖当前实现。

会话、快捷键、通知和连接器的后续行为以相应 change 与当前行为测试为准。本方案针对前端模块组织，不重新裁决这些产品语义。

## 11. 实施后的边界与取舍

- `app/App.tsx` 只安装窗口与指针行为并进入工作台；`app/composition/AppWorkspace.tsx` 拥有根状态与跨功能接线。布局分别由 `AppShell`、`ConversationWorkspace` 和 `WorkspaceRoutes` 承担，首次配置由 `AppOnboarding` 承担。删除原来的 54 字段 `ShellProps`；`AppShell` 只接 9 个布局、连接提示和插槽参数。
- 会话功能按 `composer`、`transcript`、`queue`、`requests`、`activity` 细分在 model/application/ui/data 各层中。工作区管理、模型、自动化、连接器等其余功能各有自己的目录。
- 公共入口分为 UI 的 `features/<name>/index.ts`、纯模型的 `model/index.ts`、应用接口的 `application/index.ts` 和数据适配的 `data/index.ts`。均为具名转出，只公开真实消费者需要的内容。分入口避免纯模型通过 UI 桶文件引入 React 和 Markdown 渲染器；模块内部仍直接引用自己的实现文件。
- 队列、会话订阅、看板、召唤、目录刷新、工作区文件、外观同步、自动化通过类型化服务执行宿主操作；工厂在 app 创建，并按连接生命周期保持引用。MCP、记忆、诊断也通过功能自己的数据工厂装配。没有新增通用 RPC Context，也没有把所有状态塞入 Context。
- `LiveState` 保留为根 reducer 的聚合形状，快照和子模型由对应功能定义。一次 frame 仍原子更新转录、完整工作树、请求、队列及运行台账；没有拆成多个通知时序不同的 store。运行台账和历史重放视图归 diagnostics，跨库取回与历史加载在 app 编排。
- 模型层可引用 `platform/host/contracts` 的浏览器安全线协议契约，以及 shared 中纯主题形状和纯函数；不能引用 HostBridge、组件、数据工厂或浏览器全局。契约引用不是访问宿主能力。
- 原生 UI 操作保留六个明确的平台适配器：`pick-upload`、`pick-folder`、`pick-archive`、`open-link`、`desktop-system`、`native-shortcuts`。仅 ui 层可直接引用，application/model 不可引用。这是相对于初稿的显式取舍：这些适配器只处理原生对话框、系统设置、按键可用性和链接打开，已有浏览器降级及替身注入口；再逐层传同义包装不会增加业务隔离。其余平台访问必须经 data 层。shared 不能反向引用这些适配器；头像读取与 Markdown 链接由 app 注入。
- 已有单向功能复用公开并登记：automation → connectors / skill-catalog / models（通知字段、候选形状和模型选择）；capabilities → models（兼容性）；conversation → preferences / workspaces / skill-catalog / models / library / diagnostics（输入设置、候选与结果展示）；workspaces → skill-catalog / library（任务入口候选与文件预览组件）。没有反向依赖。通用文件预览（`file-preview`，硬切 C3b 自 library 迁出：预览档判定、解码、正文、逐行差异）被 conversation / workspaces / library 三方单向复用，它自己不依赖任何功能。原先 models → conversation 的样式复用、connectors → automation 的字段包装和 workspaces → conversation 的列表类型已解除。
- 连接器状态筛选栏按用户追加要求移除，搜索保留；这是本 PR 唯一主动改变的产品交互。删除全仓无调用者的 `ComposerSettings` 和无引用的 `user-message.module.css`。

架构门禁扫描静态 import/export、类型查询、字面量动态 import、`@/` 别名、相对路径与 CSS import/composes；未知本地路径明确报错。分别检查运行时与含类型边的强连通分量。它不能证明计算产生的动态 import 不存在，也不是性能测量。

测试映射保留已有精确行为用例，并更新其目录。新增模块的引用闭包广泛到达工作台，公开转出和根装配的变更也可能影响多个功能，因此逐文件登记完整回归，没有目录级静默豁免。这是保守的回归范围，不能宣称分层已经缩短全部测试时间。未来若要缩小范围，需要用行为执行证据单独裁决。

## 助理与外部连接器入口（2026-09-07）

`connectors → mcp` 新增为单向公开依赖：外部连接器目录复用 MCP 的公开 `McpCenter` 与 `model/index` 导出的端口。MCP 继续拥有配置、测试、启用、导入与删除行为；连接器目录只提供业务提供方入口，不复制管理状态。MCP 不反向导入 connectors。组合层通过 connectors 的公开入口使用助理与外部连接器页面。职责与实际接线见 `topos-assistant-connectors/design.md` 第 9 节。
