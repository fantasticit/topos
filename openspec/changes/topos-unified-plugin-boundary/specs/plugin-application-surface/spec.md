# 插件应用界面规范

> **注记（2026-10-29）**：本规格中「短期 session」「短期 surface URL」的字面含义已被 [`topos-plugin-surface-retention`](../../../topos-plugin-surface-retention/specs/plugin-surface-retention/spec.md) 改写为「不可猜；挂载期间经 control 通道滑动续期，卸载或失效即吊销」（用户裁决 2026-10-29）。下文原文保留不改。

## ADDED Requirements

### Requirement: 通用界面槽

app SHALL 依据 manifest、management 与运行时句柄渲染通用界面槽，支持 `route`、`settings`、
`transcript-card`、`composer-addon` 与 `conversation-overlay`。app SHALL NOT 为具体插件维护页面、图标、描述、
排序映射或独立原生窗口状态。

#### Scenario: 插件贡献路由与设置

- **GIVEN** 一个新插件声明路由页和设置页
- **WHEN** 插件启用且界面入口加载成功
- **THEN** app SHALL 在声明位置展示导航入口与设置内容
- **AND** SHALL NOT 要求修改 app 路由表或插件 surface 常量

#### Scenario: 插件贡献会话观察面

- **GIVEN** 一个已启用插件声明 `conversation-overlay` runtime surface
- **WHEN** 当前会话存在且该 surface 可启动
- **THEN** app SHALL 从 catalog 在会话工作栏渲染通用入口，并在激活后打开隔离模态容器
- **AND** surface SHALL 通过受控 bridge 读取当前会话句柄并调用自己声明的控制面
- **AND** app SHALL NOT import 插件组件、检查插件 id、复制插件文案或拥有插件数据端口
- **WHEN** 用户关闭容器、插件停用、连接断开或当前会话消失
- **THEN** app SHALL 关闭或撤销该 surface，并把焦点返回入口或下一个可用工作栏动作

#### Scenario: 插件禁用

- **GIVEN** 插件正在显示 runtime 工作台面板
- **WHEN** 插件进入 draining 或 disabled 状态
- **THEN** app SHALL 停止创建新界面实例
- **AND** SHALL 关闭或替换现有实例为一致的状态页
- **AND** SHALL 清除该插件的订阅和临时句柄

#### Scenario: disabled 插件修复配置

- **GIVEN** 插件已受信且协议兼容，但行为状态为 disabled、migration-pending 或 unavailable
- **WHEN** 用户打开该插件声明的 management settings surface
- **THEN** app MAY 启动该隔离 surface，而 SHALL NOT 调用 runtime `activate()`
- **AND** surface SHALL 只取得 schema 配置、模型绑定与迁移状态桥
- **AND** route、transcript-card、composer-addon 与 conversation-overlay SHALL 保持不可启动

#### Scenario: management surface 不可用

- **GIVEN** management surface 崩溃或资源损坏
- **WHEN** 用户需要修复插件配置
- **THEN** app SHALL 提供身份无关的 JSON Schema 配置恢复编辑器
- **AND** 编辑器 SHALL NOT 包含任何官方插件字段、缺省值或条件分支

#### Scenario: disabled 插件首次录入凭据

- **GIVEN** 插件已受信但因缺少 secret slot 而 disabled 或 unavailable
- **WHEN** management surface 调用通用 `secretSet(slotId, value)`
- **THEN** host SHALL 只接受 manifest/schema 已声明的 slot 并把明文写入通用凭据 vault
- **AND** app、配置文档、日志、receipt 与后续 surface read SHALL NOT 得到该明文
- **AND** 操作 SHALL NOT 依赖 runtime control 或激活插件

#### Scenario: redacted 配置更新不删除凭据

- **GIVEN** 插件已有 secret 且 `config.read` 只返回普通字段与 secret status
- **WHEN** management surface patch 一个非 secret 配置路径
- **THEN** host SHALL 保留原 secret
- **AND** 普通 patch 触及 secret path SHALL 被拒绝
- **WHEN** 用户显式调用 `secretClear`
- **THEN** 对应 secret SHALL 删除且 status 更新为 absent

#### Scenario: 插件贡献命令面板入口

- **GIVEN** 插件 manifest 声明一个 `command-palette` app action 指向自己的 surface
- **WHEN** 插件启用
- **THEN** app SHALL 从 catalog 展示该入口并用通用 action executor 打开 surface
- **AND** app SHALL NOT import 插件 callback、复制插件文案或增加 plugin id 分支

#### Scenario: 自定义转录呈现

- **GIVEN** 插件需要平台闭合 presentation atoms 无法表达的交互卡片
- **WHEN** 插件声明转录呈现
- **THEN** 它 SHALL 提供隔离的 `transcript-card` surface
- **AND** app SHALL NOT import、注册或实现该插件的 renderer

#### Scenario: 通用 transcript surface instance

- **GIVEN** 已记录事件封存了 `surface-instance`、payload 引用和闭合 fallback descriptor
- **WHEN** host 重放该事件且对应 runtime transcript surface active
- **THEN** host SHALL 签发绑定 plugin、surface、session、event seq、payload digest、generation 与连接 epoch 的只读 instance handle
- **AND** app SHALL 只按 descriptor/surface-instance/none 分派，不检查事件名
- **AND** surface SHALL 只能用通用 `presentation.read` 读取该 handle 所属 payload

#### Scenario: transcript 插件不可用

- **GIVEN** 历史事件的 transcript surface 已停用、未安装、崩溃或版本不兼容
- **WHEN** app 呈现该事件
- **THEN** app SHALL 使用事件中封存的闭合 fallback descriptor
- **AND** SHALL NOT 恢复 work/team/subagent/artifact 等事件 switch

### Requirement: 协议声明界面执行域

插件界面 SHALL 通过 manifest 声明与激活期 surface contribution 注册选择 `embedded` 或 `isolated` 执行域。App SHALL 只实现
通用 Surface 容器和版本化 UI port，不得 import、按插件 id 分支或在自身 bundle 中保存具体插件实现。

#### Scenario: 同信任整页界面嵌入主文档

- **GIVEN** 随应用发布且已授信的插件声明一个 `execution: 'embedded'` 的 `route` 或页面级 `settings` surface
- **WHEN** manifest 声明与同 owner、同 generation 的运行时 contribution 相符
- **THEN** host SHALL 签发绑定摘要、owner、surface、generation 与短期 session 的 ESM URL
- **AND** app SHALL 动态加载该 URL，并调用版本化 `mountPluginSurface(container, port)`
- **AND** 插件 SHALL 在通用容器内建立并卸载自己的渲染根，继承宿主文档的主题、字体、弹层根与滚动上下文
- **AND** App SHALL NOT 获得或 import 插件组件、DTO、store、文案或包路径
- **AND** UI port SHALL NOT 主动交出 App store、App React root、原始 sidecar transport 或文件系统对象（API 约定，不是安全边界）

#### Scenario: embedded 执行域按完全信任对待

- **GIVEN** 一个 surface 以 `execution: 'embedded'` 装入 App 主 realm
- **THEN** 设计与实现 SHALL 视其与 App 自身代码同等信任：它能触及 `window`、`document`、App 全部内存与 `__TAURI_INTERNALS__`（含 `mint_ticket`）
- **AND** port 的 schema / owner / session 校验 SHALL NOT 被描述或依赖为对该插件的安全隔离
- **AND** host SHALL 只为 `source === 'bundled'` 的插件签发 embedded 会话；放开任何非 bundled 来源前 SHALL 先让该来源回到 `isolated`，或先为 `mint_ticket` 与 Tauri IPC 做调用来源隔离（design §23.30）

#### Scenario: 隔离界面入口执行

- **GIVEN** surface 声明 `execution: 'isolated'` 或未声明执行域
- **WHEN** 隔离容器启动
- **THEN** iframe SHALL 只带 `sandbox="allow-scripts"`
- **AND** 插件 SHALL 只获得版本化的 UI bridge、主题令牌、国际化消息和获授权贡献句柄
- **AND** SHALL NOT 获得 app store、React root、原始 sidecar transport 或文件系统对象

#### Scenario: 未授信插件申请嵌入执行域

- **GIVEN** 来源不是 `bundled`、摘要不匹配或未授信的插件声明 `execution: 'embedded'`
- **WHEN** host 校验目录或签发 Surface 会话
- **THEN** host SHALL fail closed，且不得向 App 签发模块 URL
- **AND** SHALL NOT 静默降级为在主文档执行

#### Scenario: 插件界面崩溃

- **GIVEN** 一个插件界面抛出未处理错误
- **WHEN** 通用 Surface 容器检测到装载、挂载或运行失败
- **THEN** app SHALL 只替换该插件所属 surface 为失败态
- **AND** app 主界面及其他插件 surface SHALL 继续工作

### Requirement: 受控消息 broker

插件界面与 host 的通信 SHALL 经 app broker 转发。broker SHALL 校验插件身份、surface 实例、操作、schema、权限、速率、取消和生命周期。

#### Scenario: 越权调用

- **GIVEN** 插件界面请求一个未授权贡献句柄
- **WHEN** broker 收到消息
- **THEN** broker SHALL 拒绝转发
- **AND** SHALL 返回不包含敏感细节的结构化错误
- **AND** SHALL 记录可诊断的安全事件

#### Scenario: surface 被销毁后的消息

- **GIVEN** 一个 surface 实例已关闭
- **WHEN** 旧实例发送迟到消息
- **THEN** broker SHALL 拒绝该消息
- **AND** SHALL NOT 重建订阅或重新激活插件

#### Scenario: opaque origin 首帧握手

- **GIVEN** sandboxed iframe 没有 `allow-same-origin`
- **WHEN** surface 发送首帧握手
- **THEN** app SHALL 用 `event.source` 与一次性 session nonce 验证发送方
- **AND** 验证后 SHALL 转交独占 `MessagePort`
- **AND** app SHALL 关闭该 surface 的全局 `message` 监听

#### Scenario: embedded port 与 isolated broker 共用请求裁决

- **GIVEN** embedded 模块经函数 port 发起请求，或 isolated iframe 经 MessagePort 发起同一请求
- **WHEN** App 处理请求
- **THEN** 两者 SHALL 进入同一份 schema、owner、surface、权限、速率、取消与生命周期校验
- **AND** SHALL NOT 因 transport 不同复制或放宽业务能力判据

### Requirement: surface 资源隔离交付

host SHALL 从已验证 catalog 为 surface 提供按插件摘要和 surface session 绑定的只读资源。远程部署
SHALL 使用独立 HTTPS origin；本地部署 SHALL 使用具有相同安全语义的 loopback 或已审计自定义协议。

#### Scenario: 网页加载远程插件界面

- **GIVEN** 网页 app 已连接 remote-host 且插件 surface 获准显示
- **WHEN** app 创建隔离容器
- **THEN** app SHALL 只取得不可猜的短期 surface URL
- **AND** 插件资源 SHALL 匹配 catalog 摘要并带严格 CSP
- **AND** CSP SHALL 禁止 iframe 直连网络、表单、顶层导航、子 frame 与 object
- **AND** 响应 SHALL 使用精确 MIME、`no-referrer` 与 `nosniff`
- **AND** 该 origin SHALL 与 app、控制 API 和用户内容隔离

#### Scenario: 插件升级

- **GIVEN** 插件内容摘要发生变化
- **WHEN** 新版本获信并激活
- **THEN** 旧 surface URL、缓存键和消息端口 SHALL 全部失效
- **AND** app SHALL 重新建立 surface session

### Requirement: 界面元数据归属插件

插件名称、说明、图标、分组、排序建议、surface 声明和用户可见能力摘要 SHALL 来自插件自身的可本地化元数据。app MAY 应用统一排序和产品措辞规则，但 SHALL NOT 保存具体插件副本。

#### Scenario: 元数据更新

- **GIVEN** 插件升级并修改自己的名称、图标或说明
- **WHEN** 新 manifest 生效
- **THEN** app SHALL 展示新元数据
- **AND** SHALL NOT 需要同步修改 app 源码

### Requirement: app 不保留插件影子实现

app SHALL NOT 保存具体插件的 DTO、reducer、store、hook、组件、文案、命令、路由或 lazy wrapper。
插件 surface 停用或未安装时，其实现字节 SHALL 不出现在 app 自身 bundle 中。

#### Scenario: 空 catalog 的 app 构建

- **GIVEN** app 构建时具体插件包不可解析且运行时 catalog 为空
- **WHEN** app 启动
- **THEN** app SHALL 只加载平台 shell、通用 slot host 与 broker
- **AND** SHALL NOT 包含 memory、MCP、team、desktop-pet 或其他官方插件的页面与状态代码

### Requirement: 一致的状态与降级

app SHALL 通用呈现 discovering、approval-required、disabled、migration-pending、activating、active、
draining、failed 与 incompatible 状态。状态判据 SHALL 有唯一来源且不得只靠颜色表达。

权威枚举还 SHALL 包含 `unavailable`、`degraded` 与 `disabled-with-leaks`；app 不得另造同义状态。

#### Scenario: sidecar 断连

- **GIVEN** 插件 surface 正在显示
- **WHEN** app 与 sidecar 连接中断
- **THEN** surface SHALL 进入不可操作但可解释的降级态
- **AND** SHALL 保留用户可安全保留的本地输入
- **AND** 重连后 SHALL 重新取得有效句柄而不是复用失效句柄

#### Scenario: 减少动态效果

- **GIVEN** 用户启用了减少动态效果
- **WHEN** 插件状态或 surface 切换
- **THEN** app 与插件 UI bridge SHALL 使用无位移动画或即时切换
- **AND** 信息层级与状态可辨识度 SHALL 保持不变

### Requirement: 界面实现前置设计门禁

任何影响插件管理页、设置页或插件 surface 容器的实现 SHALL 在编码前提交本 change 下的 UX 初稿与状态说明，并按仓库 UX 规则验收。

当前基线为 `S-APP-01`（`assets/plugin-surface-host-v1.png`）与 `S-APP-02`
（`assets/plugin-surface-slots-v1.png`），状态均为“UX 初稿 v1 / 2026-09-30 / 待实现对照”，
可编辑源为同名 HTML。它们 SHALL 约束通用容器的信息层级、返回路径、状态与降级；插件内部业务
页面只要求行为等价，不得借本次架构迁移重设计。

Skill route surface 与宿主的视觉接缝由 `S-SKILL-02`
（`assets/ux-skill-surface-alignment-v2-light.png` 与
`assets/ux-skill-surface-alignment-v2-dark.png`）约束，状态为“UX 初稿 v2 / 2026-10-12 /
待确认”，可编辑源为 `assets/skill-surface-alignment-v2.html`。宿主 SHALL 是页面背景与 route
页边距的唯一来源；Skill surface SHALL 保持根面透明、不得增加第二圈页面级横向内边距，并 SHALL
在首次渲染前以 `appearance.tokens` 同步文档根与 Ant Design 主题。系统
`prefers-color-scheme` SHALL NOT 覆盖宿主已经选择的明暗档；S-SKILL-01 的目录信息架构保持有效。

消息通道迁移基线为 `S-CHANNEL-01`（`assets/ux-assistant-channel-surface-v1-light.png` 与
`assets/ux-assistant-channel-surface-v1-dark.png`），状态为“UX 初稿 v1 / 2026-10-01 / 待实现对照”，
可编辑源为 `assets/assistant-channel-surface-v1.html`。它 SHALL 固定目录、固定会话入口、通道设置、
任务工作区与权限设置的既有行为；App SHALL NOT 保留消息通道 DTO、组件、文案、图标或 control 调用。

Automation 诊断迁移基线为 `S-AUTOMATION-01`
（`assets/ux-automation-diagnostics-surface-v1.png`），状态为“UX 初稿 v1 / 2026-10-01 / 已完成首轮实现对照”，
可编辑源为 `assets/automation-diagnostics-surface-v1.html`。它 SHALL 固定诊断导出的说明、选择、筛选、
分组、取消、成功与失败顺序；App SHALL 只承载平台诊断与通用 settings surface 容器。

MCP 服务迁移基线为 `S-MCP-01`（`assets/ux-mcp-surface-parity-v1-light.png`、
`assets/ux-mcp-surface-parity-v1-dark.png` 与 `assets/ux-mcp-surface-parity-v1-narrow.png`），状态为
“UX 初稿 v1 / 2026-10-02 / 待实现对照”，可编辑源为 `assets/mcp-surface-parity-v1.html`。它 SHALL
固定目录、搜索、添加、导入、编辑、测试后启用、查看工具、取消和凭据不回显的既有行为；App SHALL NOT
保留 MCP DTO、组件、业务文案、图标、control 调用或专用 RPC。

MCP route surface 与宿主的视觉接缝由 `S-MCP-02`
（`assets/ux-mcp-surface-alignment-v2-light.png` 与
`assets/ux-mcp-surface-alignment-v2-dark.png`）约束，状态为“UX 初稿 v2 / 2026-10-12 /
待确认”，可编辑源为 `assets/mcp-surface-alignment-v2.html`。宿主 SHALL 是页面背景与 route
页边距的唯一来源；MCP surface SHALL 保持根面透明、不得增加第二圈页面级横向内边距，并 SHALL
在首次渲染前以 `appearance.tokens` 同步文档根与 Ant Design 主题。系统
`prefers-color-scheme` SHALL NOT 覆盖宿主已经选择的明暗档。

硬切 A2 的插件页基线为 `S-PLUGIN-A2`（design §23.6；`assets/ux-plugin-page-a2-v2-empty-light.png`、
`…-empty-dark.png`、`…-rejected-light.png`、`…-rejected-dark.png`、`…-rejected-narrow.png`、
`…-builtin-light.png`、`…-error-light.png`、`…-error-dark.png` 与局部对照图
`assets/ux-plugin-page-a2-v2-compare.png`），状态为“UX 初稿 v2 / 2026-10-07 / 未确认”（替代同日 v1），
可编辑源为 `assets/plugin-page-after-kernel-removal-v2.html`。它 SHALL 约束旧管理面删除后「插件」页签只剩
「可配置的插件」与「内置插件」两组、未生效斜杠命令在提供方插件卡内的呈现，以及命令列表读取失败的错误态。

![S-PLUGIN-A2-02 亮色：未生效命令挂在提供方插件卡内](../../assets/ux-plugin-page-a2-v2-rejected-light.png)

![S-PLUGIN-A2-05 亮色：命令列表读取失败](../../assets/ux-plugin-page-a2-v2-error-light.png)

D1 的内置插件卡基线为 `S-APP-29`（design §23.27；`assets/ux-d1-capability-card-v1-light.png`、`…-dark.png`、
`…-narrow-light.png`），状态为“UX 初稿 v1 / 2026-10-10 / 未确认”，设计源 `assets/render-d1-capability-card.mjs`。
内置插件卡 SHALL 只以清单显示名作名称，SHALL NOT 在卡面上显示插件包名或能力键；其余元素与 `S-PLUGIN-A2` 相同。

![S-APP-29 内置插件卡不再显示包级标识（亮）](../../assets/ux-d1-capability-card-v1-light.png)

会话检视分区槽基线为 `S-APP-06`（`assets/ux-inspector-slots-v1-light.png`、
`assets/ux-inspector-slots-v1-dark.png`、三个新增态逐张 `assets/ux-inspector-slots-v1-{loading,failed,disabled}-{light,dark}.png`
与 `assets/ux-inspector-slots-v1-narrow.png`；现状对照 `assets/ux-inspector-slots-v1-baseline-*.png`），状态为
“UX 初稿 v1 / 2026-10-07 / 初稿”，可编辑源为 `assets/inspector-slots-v1.html`，交互约定见 design §23.7。
它 SHALL 约束 `conversation-inspector` 分区的排序、标题行归属、加载、失败、断连、停用与空态；分区主体
SHALL 与现状截图视觉等价，由各 owner 切片自行对照。

![S-APP-06 会话检视分区槽（亮）](../../assets/ux-inspector-slots-v1-light.png)

![S-APP-06 会话检视分区槽（暗）](../../assets/ux-inspector-slots-v1-dark.png)

条目标记与活动摘要（U6 `mark` / U7 `activity`）基线为 `S-APP-07` 与 `S-APP-08`（全板
`assets/ux-activity-mark-v2-{light,dark}.png`，逐屏 `assets/ux-activity-mark-v2-{mark,mark-degrade,fixes,activity,activity-degrade,activity-stack,motion}-{light,dark}.png`，
窄窗口 `assets/ux-activity-mark-v2-narrow-{light,dark}.png`；现状对照 `assets/ux-activity-mark-v1-baseline-*.png`），状态为
“UX 初稿 v2 / 2026-10-08 / 初稿”（替代同日 v1），可编辑源为 `assets/activity-mark-v2.html`，交互约定、闭集、裁决记录与
仍未决问题见 design §23.9。它 SHALL 约束描述符条目标记的闭集取值与视觉、活动面板对带 `activity` 描述符的通用投影，
以及插件停用、未知取值、多插件并存与跨插件去重、长文本与无障碍下的表现；Work / Subagent / Team 现有卡片与活动行
SHALL 与现状截图视觉等价，`S-APP-07d` 所列三处修正（`pending` 静态图形、`stopped` 独立图形、活动标题省略号）除外，
这三处 SHALL 以 `S-APP-07d` 设计图而非前后截图逐像素一致为验收证据。

![S-APP-07a/b 条目标记闭集与迁移后清单卡（亮）](../../assets/ux-activity-mark-v2-mark-light.png)

![S-APP-07d 借迁移修正的三处现状画法（暗）](../../assets/ux-activity-mark-v2-fixes-dark.png)

![S-APP-08a 迁移后活动面板与字段来源（暗）](../../assets/ux-activity-mark-v2-activity-dark.png)

#### Scenario: 尚无 UX 初稿

- **GIVEN** 界面实现任务准备开始
- **WHEN** 对应初稿、窄窗、亮暗主题、失败态或减少动态效果说明缺失
- **THEN** 界面实现 SHALL 保持阻塞
- **AND** 缺失项 SHALL 先补入本 change 的 design/spec 资产

#### Scenario: 初稿到实现的验收映射

- **GIVEN** `S-APP-01` 与 `S-APP-02` 已先于界面代码提交
- **WHEN** app 通用 surface host 完成实现
- **THEN** SHALL 对照验证亮色、暗色、1440px 宽窗口与 390px 窄窗口
- **AND** SHALL 覆盖正常、加载、approval-required、disabled、failed、degraded 与断连输入保留
- **AND** 键盘 SHALL 能从 app 导航进入 surface，并始终经 iframe 外的显式返回控件离开
- **AND** `prefers-reduced-motion` 下 SHALL 取消位移、淡入与 skeleton 闪动但保留相同状态信息

#### Scenario: 会话检视分区的新增可见态

- **GIVEN** `S-APP-06` 已先于 `conversation-inspector` 界面代码提交
- **WHEN** 多个插件声明 `conversation-inspector` surface 且其中一个加载失败、一个已停用
- **THEN** 分区 SHALL 按 manifest `order` 升序排列，失败分区 SHALL 占住原位并只替换自身为三段式失败卡
- **AND** 失败卡 SHALL 只提供「重新加载」（换新 session 与 MessagePort）与前往「插件」页两个真实动作
- **AND** 停用插件的分区 SHALL 被移除，页签底部 SHALL 以一行说明并给出「管理插件」，不执行插件代码
- **AND** 仍有分区未答复时 SHALL NOT 显示「当前会话尚无可监控内容。」
- **AND** 亮色、暗色、1440px、390px、键盘焦点与减少动态效果 SHALL 分别对照验证

#### Scenario: 条目标记与活动摘要的新增可见态

- **GIVEN** `S-APP-07` 与 `S-APP-08`（v2）已先于 `mark` / `activity` 界面代码提交
- **WHEN** 两个插件各上报带 `activity` 的键控描述符，其中一个随后停用，且某条目的 `mark` 不在闭集内
- **THEN** 标记的图形、色调与读屏名 SHALL 只由闭集取值决定，插件 SHALL NOT 能指定标记或状态徽章的颜色
- **AND** 闭集外的 `mark` SHALL 按缺席处理：标记位留空、状态字照常显示，SHALL NOT 落到任何缺省图形
- **AND** 活动行 SHALL 按各 (owner, key) 首帧先后平铺排列、原位替换，单个插件超出上限时 SHALL 以一行文字说明省略的数量
- **AND** 带相同 `correlation.key` 的多行 SHALL 只保留依赖方插件那一行，方向 SHALL 只取平台已知的插件依赖图
- **AND** 面板总进度 SHALL 由平台按活动条目 `status` 汇总，SHALL NOT 由任何插件提供
- **AND** 停用插件的活动行 SHALL 被移除并在本次打开期间以一行说明给出「管理插件」；转录中的卡片 SHALL 保留且停止旋转
- **AND** 亮色、暗色、1440px、390px、键盘焦点、长文本与减少动态效果 SHALL 分别对照验证

#### Scenario: 输入框工具条浮层扩展的新增可见态

- **GIVEN** 插件声明 `slot: 'composer-addon'`、`layout: 'popover'` 的 surface（design §23.11，屏幕 S-APP-09，UX 初稿 v1，
  2026-10-08，状态：初稿；设计源 `assets/composer-popover-addon-v1.html`）
- **WHEN** 插件 active、后台已连上且当前有会话
- **THEN** App SHALL 在输入框工具条右侧（模型选择之前）画一枚通用触发钮：有 `surface.report.progress` 时画成圆环、否则画
  surface 图标，读屏名取 `surface.report.label` 或 surface 标题
- **AND** 点开后 App SHALL 在平台浮层里装该 surface 的常驻 iframe（关着时隐藏而不卸载），标题行与关闭钮归平台，
  Esc / 点外 / 再点触发钮关闭且焦点回到触发钮
- **AND** 插件停用、后台未连上或无会话时 SHALL NOT 画触发钮、SHALL NOT 发起任何 control 调用；打开中被停用即关闭浮层
- **AND** `popover` 布局只对 `composer-addon` 槽合法，`progress` 越出 0–1 或 `label` 超过 60 字的上报整条拒收

![S-APP-09b 点开（亮）](../../assets/ux-composer-popover-addon-v1-open-light.png)

#### Scenario: External Agent 界面迁移的等价与新增可见态

- **GIVEN** `S-APP-11` … `S-APP-17`（含 `S-APP-11b`；design §23.15，UX 初稿 v2，2026-10-08，状态：初稿；设计源
  `assets/external-agent-surfaces-v2.html`，现状基线 `assets/ux-external-agent-surfaces-v1-baseline-*.png`；v1 已被替代）已先于 C8-6 界面代码提交
- **WHEN** 外部 Agent 的会话转录、输入框扩展、运行记录、档案页与上下文设置改由 owner 的隔离 surface 提供
- **THEN** 迁移后的会话页、输入框与运行记录卡片 SHALL 与现状基线视觉等价，App SHALL NOT import 外部 Agent 的组件、DTO、文案或实时帧事件名
- **AND** 运行记录 SHALL 作为「任务监控」页签里的 `conversation-inspector` 分区出现，检视列 SHALL NOT 再有独立的「Agent 活动」页签（`S-APP-11b`，用户裁决）
- **AND** 固定执行引擎的会话 SHALL 使用通用输入框加 `composer-addon` 身份行（`S-APP-12`），绑定动作 SHALL 同时写入会话归属事实
- **AND** 会话归属插件缺席时，宿主 SHALL 只返回错误码与归属插件标识；App SHALL 打开会话即禁用输入区，并按插件目录解析的显示名拼三段式提示，解析不到时 SHALL 用通用降级文字，SHALL NOT 显示包名或插件标识；不在目录时下一步 SHALL 为「新建任务」（`S-APP-13a/b`）
- **AND** 归属插件已启用但尚未就绪时 SHALL 显示中性过渡态、保留草稿并禁用发送（`S-APP-13c`）
- **AND** 本代认领者尚未发布过队列快照时，平台 SHALL 推断为「尚未发布」并显示恢复占位，SHALL NOT 显示空态文案或隐藏排队条（`S-APP-14`）
- **AND** 档案页 SHALL 为 External 自有的 `route` 页面；加载中、失败、停用三态 SHALL 复用 §23.7 / §23.13 的通用实现（`S-APP-15`）；新建任务不复用已绑定会话 SHALL 与现状等价（`S-APP-16`）
- **AND** 档案页 SHALL 遵循 `S-EXT-01`（design §23.15）：宿主 SHALL 是页面级边距的唯一来源；连接建立后 SHALL 并发读取外观与档案；档案未就绪时 SHALL 显示与最终卡片同栅格的静态骨架且 SHALL NOT 显示空态，只有成功返回空列表后才显示空态
- **AND** 插件目录中存在已停用、且声明了 `@` 收件人扩展的插件时，`@` 候选列表底部 SHALL 显示一行含该插件显示名的提示，说明 `@` 将作为普通文字发送，并给出「前往「插件」页」；该提示 SHALL NOT 拦截发送或进入转录（`S-APP-17`，用户裁决）
- **AND** 亮色、暗色、1280px、390px、键盘焦点、长文本与减少动态效果 SHALL 分别对照验证

![S-APP-11b 运行记录并入「任务监控」（亮）](../../assets/ux-external-agent-surfaces-v2-s11b-light.png)

![S-APP-13a 归属插件已停用（亮）](../../assets/ux-external-agent-surfaces-v2-s13a-light.png)

![S-APP-14 宿主重启后的恢复占位（亮）](../../assets/ux-external-agent-surfaces-v2-s14-light.png)

![S-APP-17 @ 候选列表底部提示（亮）](../../assets/ux-external-agent-surfaces-v2-s17-light.png)

![S-EXT-01 Agent 运行时首屏加载态（亮）](../../assets/ux-external-agent-runtime-readiness-v1-loading-light.png)

![S-EXT-01 Agent 运行时内容态（亮）](../../assets/ux-external-agent-runtime-readiness-v1-ready-light.png)

#### Scenario: 消息通道 surface 行为等价迁移

- **GIVEN** `S-CHANNEL-01` 已先于消息通道界面代码提交
- **WHEN** 消息通道 route 与 conversation-overlay surface 完成实现
- **THEN** 未连接、已连接、打开对话、设置、重新授权、测试投递、重试与移除 SHALL 保持既有操作顺序
- **AND** App SHALL 只从 catalog 渲染入口并使用通用容器，不得 import 消息通道组件或解析通道 DTO
- **AND** 打开既有会话 SHALL 只经 `conversation.open`，broker SHALL 核对工作区可见且会话属于该工作区
- **AND** 亮色、暗色、1440px、390px、键盘与减少动态效果 SHALL 分别对照验证

#### Scenario: Automation 诊断 settings surface 行为等价迁移

- **GIVEN** `S-AUTOMATION-01` 已先于 Automation 诊断界面迁移代码提交
- **WHEN** 诊断导出改由 Automation 的隔离 `settings` surface 提供
- **THEN** App SHALL 只按 catalog 渲染入口，不得 import Automation 组件、类型、文案或数据命令
- **AND** 说明、选择、筛选、分组、取消、成功结果、失败与打开所在位置 SHALL 保持既有操作顺序
- **AND** 平台运行环境检查、失败运行与对话回放 SHALL 在插件 surface 失败或停用时继续可用
- **AND** 亮色、暗色、1440px、390px、键盘与减少动态效果 SHALL 分别对照验证

#### Scenario: MCP 服务 route surface 行为等价迁移

- **GIVEN** `S-MCP-01` 已先于 MCP 界面迁移代码提交
- **WHEN** MCP 服务目录与连接管理改由 MCP 插件的隔离 `route` surface 提供
- **THEN** App SHALL 只按 catalog 渲染入口，不得 import MCP 组件、类型、文案、图标或数据命令
- **AND** 搜索、添加、导入预览、编辑、测试后启用、查看工具、删除与取消 SHALL 保持既有操作顺序
- **AND** 测试成功 SHALL NOT 自动启用服务，取消或失败 SHALL NOT 覆盖上一份可用配置与清单
- **AND** 凭据 SHALL 只经 write-only secret/handle 传输，不得在 surface、日志或错误中回显原值
- **AND** 亮色、暗色、1440px、390px、键盘与减少动态效果 SHALL 分别对照验证

#### Scenario: 删除旧管理面后未生效命令挂到提供方插件卡

- **GIVEN** `S-PLUGIN-A2` 已先于 A2 界面代码提交
- **WHEN** 「插件」页签渲染且宿主返回的有效命令表含被拒条目
- **THEN** 页签正文 SHALL 只含「可配置的插件」与「内置插件」两组，不得出现批准、停用或删除旧来源插件的动作
- **AND** 每条被拒命令 SHALL 按「可配置的插件」卡 →「内置插件」卡 → 组尾「未归属的命令」卡的顺序归入恰好一张卡，不得丢弃或重复
- **AND** 理由中的插件 SHALL 以 catalog 解析出的显示名称呈现；解析不到时 SHALL 写「未识别的插件」，不得回落成插件 id
- **AND** 两插件撞名时每张卡 SHALL 指出各自的对方，下一步 SHALL 只指向页面上真实存在的动作
- **AND** 无被拒命令时卡内 SHALL NOT 出现任何标记；理由 SHALL 完整显示、不截断不折叠
- **AND** 目录变更或能力启用/停用成功后 SHALL 重新读取命令表并原位更新
- **AND** 亮色、暗色、1440px、390px 与键盘焦点 SHALL 分别对照验证

#### Scenario: 命令列表读取失败不得冒充全部生效

- **GIVEN** `plugin.commands` 读取失败或返回无法解析的结果
- **WHEN** 「插件」页签渲染
- **THEN** 页签正文顶部 SHALL 出现三段式错误提示与「重试」动作，App 状态 SHALL 区分“读取失败”与“有效且为空”
- **AND** 已有上一次成功结果时 SHALL 保留并标明其为上一次读取的结果，不得以空表覆盖
- **AND** 重试 SHALL 再次调用 `plugin.commands`；成功后提示 SHALL 消失

### Requirement: 智能体 owner surface 必须自行渲染目录

Team 插件的 route surface SHALL 由插件注册并自行渲染 Agent 与 Agent 小队，App SHALL NOT 注入 React 节点、渲染函数或其它
插件专用 UI。目录数据可经版本化 UI port 跨边界取得；执行域改为 embedded 后仍不得恢复 App 静态 import。S-TEAM-01
（design §23.29，UX 初稿 v1，2026-10-12，状态：已实现待验收；可编辑源
`assets/agent-catalog-owner-surface-v1.html`）约束两个目录与组建小队弹层。

![S-TEAM-01 Agent 目录（亮）](../../assets/ux-agent-catalog-owner-surface-v1-agents-light.png)

![S-TEAM-01 Agent 小队目录（亮）](../../assets/ux-agent-catalog-owner-surface-v1-teams-light.png)

![S-TEAM-01 组建小队弹层（亮）](../../assets/ux-agent-catalog-owner-surface-v1-modal-light.png)

#### Scenario: 目录数量与正文来自同一份跨边界数据

- **GIVEN** `catalog.read({ kind: 'summons' })` 返回 Agent 与 Agent 小队
- **WHEN** Team 的协议注册 route surface 完成加载
- **THEN** 页签数量与正文 SHALL 从同一份目录求得，任一项均不得因宿主未提供 React slot 而缺席
- **AND** Agent 与小队 SHALL 使用同一套列表层级，不得一档为空、一档退化成另一套卡片或裸列表
- **AND** 加载、空列表与读取失败 SHALL 分别有可辨状态，均不得呈现为无说明的空白正文

#### Scenario: 组建小队弹层受视口约束

- **GIVEN** 用户从 Agent 小队页签打开组建小队弹层
- **WHEN** 窗口为 1280px 或 390px，且表单或候选 Agent 超出首屏
- **THEN** 标题与底部动作 SHALL 固定，弹层正文 SHALL 是唯一的外层滚动容器
- **AND** 弹层 SHALL 不高于可视区域、不得产生横向溢出，窄窗口 SHALL 改为单列
- **AND** Esc、取消与关闭 SHALL 只关闭当前浮层并把焦点交回触发按钮
- **AND** 亮色、暗色、长名称、长摘要、键盘与减少动态效果 SHALL 分别对照验证

#### Scenario: Agent 卡片保留完整身份与详情（S-TEAM-02）

- **GIVEN** `catalog.read({ kind: 'summons' })` 返回 Agent 或 Agent 小队的展示字段与头像引用
- **WHEN** Team owner 渲染智能体目录
- **THEN** 每一项 SHALL 以卡片呈现名称、能力摘要和可用的职业／领域信息，不能降级成只剩首字母与来源的裸行
- **AND** 头像引用 SHALL 经 `catalog.read({ kind: 'avatar' })` 按需读取，只有缺失或读取失败时才 SHALL 使用名字首字兜底
- **AND** 鼠标点击、Enter 与 Space SHALL 打开同一详情弹层，详情 SHALL 展示能力、领域、快捷提问及可用的小队成员信息
- **AND** 页面 SHALL 只有宿主正文一个滚动主人，窄窗口 SHALL 退为单列且不得横向溢出

#### Scenario: 详情通过平台协议召唤

- **GIVEN** Agent 详情弹层已经打开且平台提供创建任务能力
- **WHEN** 用户选择快捷提问或点击详情底部的召唤主动作
- **THEN** Team owner SHALL 经版本化 surface 平台能力提交召唤引用与开场白
- **AND** App SHALL 创建新任务、选择该召唤对象并带入开场白，不得要求 App 静态 import Team 插件组件
- **AND** 成功后详情 SHALL 关闭并导航到新任务；能力不可用时召唤动作 SHALL 不出现，不得呈现为点击无响应

### Requirement: 嵌入式整页 Surface 恢复宿主版式与既有功能

S-APP-31（design §23.30，UX 初稿 v1，2026-10-12，状态：初稿／待确认；可编辑源
`assets/embedded-surface-parity-v1.html`）约束 route 与页面级 settings Surface 的连续工作面、真实内容与装载性能。

![S-APP-31 智能体嵌入 Surface（亮）](../../assets/ux-embedded-surface-parity-v1-agents-light.png)

![S-APP-31 定时任务嵌入 Surface（暗）](../../assets/ux-embedded-surface-parity-v1-automation-dark.png)

#### Scenario: 宿主与插件页面只有一层版式

- **GIVEN** embedded route surface 已挂载到 App 的通用正文容器
- **WHEN** 用户在智能体、技能、MCP 服务、Agent 运行时或定时任务页面滚动和打开弹层
- **THEN** 横向页边距 SHALL 只由宿主 `--space-page-inline` 提供一次，页面级纵向滚动 SHALL 只有宿主一个 owner
- **AND** 插件根 SHALL NOT 设置第二层页面 padding、viewport 高度、不透明页面底色或嵌套页面滚动
- **AND** 弹层、主题、字体、焦点环与滚动条 SHALL 使用同一宿主文档环境
- **AND** 页面 SHALL 不出现 iframe 的浏览器右键菜单

#### Scenario: 既有页面能力等价恢复

- **GIVEN** main 基线具有真实头像、目录、搜索、筛选、配置、编辑、删除、详情、空态与错误态
- **WHEN** 对应 owner 改由 embedded 模块注册并渲染
- **THEN** 上述能力 SHALL 保持，且不得以首字母占位、空白正文或截断卡片替代可用数据
- **AND** 智能体 SHALL 展示可解析的真实头像；技能 SHALL 使用清晰列表层级；Automation SHALL 不出现与宿主主题相反的整块背景
- **AND** 知识库 SHALL 与宿主保持连续背景，工作区选择、刷新、整理、空态、目录与阅读区 SHALL 由 Wiki owner 自行渲染，不得以独立文档底色或 iframe 滚动壳包裹
- **AND** 技能目录 SHALL 遵循 `S-APP-31-SKILL`：一行一项、名称和说明不被卡片外壳裁切，宽屏来源与动作分栏，390px 下主动作仍可见；详情、安装、删除、搜索和来源筛选行为保持等价
- **AND** 加载、空、失败与禁用 SHALL 分别可辨，失败 SHALL 提供真实可执行的恢复动作
- **AND** 亮色、暗色、1440px、390px、键盘与减少动态效果 SHALL 分别对照验证

#### Scenario: 首屏按需加载并可取消

- **GIVEN** 用户首次进入 embedded route surface
- **WHEN** App 请求会话、加载模块并挂载 owner 界面
- **THEN** 页面 SHALL 立即保留与最终布局同尺寸的宿主页面框架；若加载超过约 150 ms，才显示加载占位，不等待 iframe 握手
- **AND** 同一摘要的后续打开 SHALL 复用模块缓存，不重复下载实现字节
- **AND** 离开路由时，近期页面 MAY 保留 DOM 与会话以供返回；隐藏期间 SHALL 关闭宿主主题订阅，主题订阅与退订请求只维护本地意图、不连接宿主；其余新平台请求及跨越隐藏期的迟到响应 SHALL 被拒绝
- **AND** 缓存淘汰、停用、升级或连接换代 SHALL 调用 disposer、取消订阅并拒绝旧 session 的迟到请求

2026-10-25 的加载阈值与路由缓存裁决见 [topos-plugin-route-cache](../../../topos-plugin-route-cache/design.md)。原规则在离开路由时立即卸载页面；该裁决改为有界保留页面，隐藏期关闭宿主订阅并阻断一般平台请求，过期或失效时仍完整清理。其他 surface 槽位继续按原卸载规则执行。

#### Scenario: 目录树相位切换不重排

- **GIVEN** 侧栏目录同时包含空闲与非空闲会话
- **WHEN** 用户选择一条会话，且宿主随后广播运行、排队、待确认、失败或空闲相位
- **THEN** 每行 SHALL 保留同尺寸的状态轨道，标题、时间、命中区域与行高 SHALL 不因状态图标出现或消失而移动
- **AND** 空闲轨道 SHALL 不暴露伪状态语义，非空闲状态 SHALL 保留既有可访问名称、字形与减少动态效果行为

#### Scenario: 内置插件列表优先暴露待配置项（S-APP-33）

- **GIVEN** `plugin.list` 同时返回缺少额外配置、普通可管理与固定启用的能力块
- **WHEN** App 渲染「内置插件」列表
- **THEN** `needsConfig` 有值的条目 SHALL 排在最前，`pinned` 或 `requiredBy` 表示的固定启用条目 SHALL 排在最后，其余条目 SHALL 位于两者之间
- **AND** 同一档内 SHALL 保留宿主清单顺序，不得按插件 ID、包名或 App 内置表重排
- **AND** 每行 SHALL 使用同一末端动作区域容纳模型配置入口、启停开关或固定状态；配置入口不得留在正文中部
- **AND** 模型摘要 SHALL 保持可读但不得把条目扩成独立卡片；窄窗口动作 SHALL 按 DOM 顺序折到正文下方且仍可由键盘到达
- **AND** 排序与布局 SHALL 只消费 `CapabilityRow` 的协议字段，不得静态导入或识别具体插件实现

#### Scenario: 技能目录以只读详情和新对话为主路径（S-APP-34）

- **GIVEN** 技能 owner surface 已取得技能目录与某份技能的 Markdown 正文
- **WHEN** 用户浏览目录、打开详情或点击卡片加号
- **THEN** 宽屏目录 SHALL 以三列紧凑卡片展示真实头像、名称、说明与来源，窄屏 SHALL 重排为单列且不得裁切卡片动作
- **AND** 卡片主体 SHALL 打开剥离 YAML frontmatter 的只读 Markdown 详情，不得提供正文编辑框、保存动作或写控制调用
- **AND** 卡片加号 SHALL 通过通用 `conversation.create` 创建新对话并预置该技能的 `@skill{name}` 引用，不得修改当前会话草稿
- **AND** `conversation.create` SHALL 允许不带召唤引用的通用创建；App SHALL 只编排新会话与预置草稿，不得识别技能 ID、技能语法或静态导入技能插件
- **AND** 搜索、来源筛选、安装与可删除技能的删除能力 SHALL 保持，详情和目录动作 SHALL 均可由键盘到达

#### Scenario: 缺省插件页面聚合进动态更多菜单（S-APP-35）

- **GIVEN** 插件目录同时包含 `navPlacement: primary` 与缺省的 route surface
- **WHEN** App 渲染侧栏导航
- **THEN** 宿主「插件」与 primary surface SHALL 作为稳定一级入口，缺省 surface SHALL 只在单一「更多」菜单中呈现
- **AND** 「更多」菜单 SHALL 按目录既有顺序使用 surface 提供的标题、图标与 route ID，不得按插件 ID、包名或 App 内置表重建
- **AND** 当前路由属于缺省 surface 时，「更多」触发器与对应菜单项 SHALL 具有可访问的当前状态；选择菜单项 SHALL 导航并关闭菜单
- **AND** 没有缺省 surface 时 SHALL 不渲染空的「更多」入口；折叠侧栏与键盘操作 SHALL 保持所有缺省页面可达
- **AND** 技能是否常驻 SHALL 由技能插件的通用 `navPlacement` 清单字段声明；App SHALL NOT 静态导入技能或任何其它插件代码

#### Scenario: 我的文件由 owner 注册为固定一级入口（S-APP-35B）

- **GIVEN** 产物 owner 的“我的文件” route surface 声明 `navPlacement: primary` 与最低一级导航 order
- **WHEN** App 渲染展开或折叠侧栏
- **THEN** “我的文件” SHALL 作为固定一级入口紧邻“新建任务”，不得进入“更多”菜单
- **AND** 其他 primary surface SHALL 继续按 order 排列，宿主“插件”入口随后呈现，缺省 surface SHALL 继续聚合进“更多”
- **AND** 随应用发布的 primary surface SHALL 使用全局唯一 order，发行门禁 SHALL 拒绝重复占位
- **AND** App SHALL 只消费通用 placement、order、标题、图标与 route ID，不得识别产物插件 ID、surface ID 或“我的文件”标题

#### Scenario: 弹窗内插件正文不绘制第二张页面（S-APP-36）

- **GIVEN** 插件 surface 由宿主弹窗承载，且 owner 能以 embedded ESM 提供同一界面
- **WHEN** 用户打开该插件弹窗
- **THEN** owner SHALL 通过协议注册 `execution: embedded` 的模块入口，正文根 SHALL NOT 绘制独立文档背景、viewport 壳或嵌套页面滚动
- **AND** 宿主 SHALL 继续独占弹窗表面、标题、遮罩、portal 与滚动边界，owner 只绘制自己的正文与交互状态
- **AND** App SHALL NOT 为记忆、轨迹或其它具体 owner 导入包、枚举插件 ID 或添加背景特判
- **AND** isolated 独立调试入口 MAY 保留自己的文档背景，但不得作为生产弹窗入口

#### Scenario: 侧栏页脚跨路由保持原位（S-APP-37）

- **GIVEN** 侧栏已展开或折叠，且中间任务目录可能滚动
- **WHEN** 用户在宿主页、embedded 插件页与 isolated 插件页之间切换
- **THEN** 「设置」入口 SHALL 始终占据侧栏最后一行，不得随正文路由、iframe 尺寸或任务内容移动
- **AND** 展开态 SHALL 与一级导航复用相同的行高、左右内边距、图标轨道和命中宽度，不得依赖 Ant Button 缺省几何
- **AND** 折叠态 SHALL 保留统一的 40px 图标命中区，且中间目录滚动不得影响页脚位置

### Requirement: app effect 不依赖 surface

app SHALL 在 host 连接层处理版本化通用 app effects，不要求对应插件 surface 已打开。处理器 SHALL
依据 effect kind 与 capability schema 分派，不得依据 plugin id 编写分支。

#### Scenario: 重连后恢复声明式状态

- **GIVEN** app 断连前收到过外观 desired state
- **WHEN** app 重连并取得新 connection epoch
- **THEN** app SHALL 丢弃旧句柄与旧 ack
- **AND** SHALL 只应用 host 为新 epoch 重放的最新 desired state

#### Scenario: catalog generation 变化但 tombstone 丢失

- **GIVEN** app 已应用某插件 generation 的 desired state
- **AND** app 在断线期间漏收了该 generation 的 tombstone
- **WHEN** 重连后的 catalog 表明该 generation 已失效
- **THEN** app SHALL 依据本地已应用所有权表执行该 effect kind 的 reset
- **AND** SHALL NOT 等待旧插件再次发送消息
