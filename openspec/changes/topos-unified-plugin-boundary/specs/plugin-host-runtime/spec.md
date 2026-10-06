# 插件宿主运行时规范

## ADDED Requirements

### Requirement: 通用组合管线

CLI 与桌面 host SHALL 只选择插件来源、提供平台接缝并执行部署策略。组合根 SHALL NOT import 具体插件入口、枚举具体插件 id 或重建插件内部贡献。

#### Scenario: 组合根启动插件

- **GIVEN** catalog 返回一组满足协议的候选插件
- **WHEN** 组合根启动
- **THEN** 它 SHALL 把候选项交给统一解析与激活管线
- **AND** SHALL 只注入该宿主具备的平台接缝
- **AND** SHALL NOT 依据插件 id 选择注册代码

#### Scenario: 两个宿主装配不同集合

- **GIVEN** CLI 与桌面 host 采用不同部署策略
- **WHEN** 两者分别启动
- **THEN** 它们 MAY 选择不同的 bundled 插件集合和平台接缝
- **AND** 这种差异 SHALL 表达为目录输入与策略数据
- **AND** SHALL NOT 复制插件实现到组合根

#### Scenario: 空 catalog 启动

- **GIVEN** 所有具体插件包不可解析且 catalog 为空
- **WHEN** host 启动
- **THEN** host SHALL 初始化平台接缝、通用 loader 与控制面
- **AND** SHALL NOT 注册任何插件工具、RPC、后台服务或领域事件 projector
- **AND** SHALL NOT 因缺少官方插件包而构建或启动失败

### Requirement: 旧 CLI 兼容是 owner-scoped 可选 overlay

旧 CLI 静态 alias SHALL 只声明命令、`--` 前精确 raw-token 触发选项与退役版本，不得含独立行为入口。
`claim` 与 `execute` SHALL 只由同一 owner 的正常 runtime activation 注册，并在调用前后复验精确
`{id, version, generation}`。零插件或零 alias 时，平台原生 `run` SHALL 保持完整可用。

#### Scenario: owner 不可用

- **GIVEN** 静态 alias 的 owner disabled、failed、blocked、revoked 或协议不兼容
- **WHEN** 用户提交显式 alias 或可能由动态 claim 识别的调用
- **THEN** 平台 SHALL NOT 加载或调用该 owner 的 `claim` 或 `execute`
- **AND** 显式 alias SHALL 返回稳定 unavailable
- **AND** 动态调用 SHALL 继续由平台原生命令处理，不得回退到主模型模拟 owner 行为

#### Scenario: owner 在调用中换代

- **GIVEN** 唯一活跃 owner 开始 `claim` 或 `execute`
- **WHEN** 其 generation 在异步调用返回前进入 draining、被撤销或被替换
- **THEN** 本次调用 SHALL fail-closed
- **AND** SHALL NOT 把旧 generation 的 claim 或退出码作为当前结果

#### Scenario: 静态 alias 冲突

- **GIVEN** 两个 manifest 对同一命令声明重叠的精确 trigger token
- **WHEN** 宿主建立插件目录
- **THEN** 宿主 SHALL 在执行任一 owner 代码前整体拒绝该目录
- **AND** SHALL NOT 先注册或执行任一 claimant

### Requirement: 工作区脚手架不得创建无 owner 资产

CLI 的工作区初始化脚手架 SHALL 只创建当前宿主能够交付且后续能够发现的样例资产。脚手架范围与
插件领域目录归属 SHALL 分离；组合根不得为插件预写 owner 无法发现的领域文件。

`S-WORKFLOW-CLI-01`（v1，2026-10-05）是待确认、待实现对照的 UX 初稿，未宣称用户确认。可编辑 HTML 源为
[`../../assets/workflow-cli-scaffold-v1.html`](../../assets/workflow-cli-scaffold-v1.html)。

![Workflow CLI 脚手架亮色初稿](../../assets/ux-workflow-cli-scaffold-v1-light.png)

![Workflow CLI 脚手架暗色初稿](../../assets/ux-workflow-cli-scaffold-v1-dark.png)

![Workflow CLI 脚手架窄屏初稿](../../assets/ux-workflow-cli-scaffold-v1-narrow.png)

#### Scenario: 首次初始化工作区

- **GIVEN** 用户初始化一个尚未包含 Topos 样例资产的工作区
- **WHEN** CLI 写入缺省脚手架
- **THEN** 它 SHALL 保留两个 Agent 样例与一个团队样例
- **AND** SHALL NOT 新建扁平路径 `workflows/look-first.md`
- **AND** SHALL 保持现有初始化结果的输出结构

#### Scenario: 已有 workflow 字节

- **GIVEN** 工作区已经包含 workflow 目录或文件
- **WHEN** 用户首次初始化或重复执行初始化
- **THEN** CLI SHALL NOT 删除或覆盖任何既有 workflow 字节

#### Scenario: 重复初始化

- **GIVEN** 工作区脚手架已经完成初始化
- **WHEN** 用户再次运行初始化
- **THEN** CLI SHALL 幂等完成
- **AND** SHALL NOT 再输出新增样例清单

### Requirement: 四层激活作用域

宿主 SHALL 支持进程、工作区、会话、运行四层插件 activation scope。平台签发的句柄 SHALL 绑定
scope epoch，作用域失效后 fail-closed。平台不承诺检查同进程插件的任意 JS 闭包。

#### Scenario: 运行结束

- **GIVEN** 插件在一次运行中注册了临时工具拦截器和事件监听
- **WHEN** 运行结束
- **THEN** 运行级贡献 SHALL 被回收
- **AND** 会话级与工作区级贡献 SHALL 保持有效

#### Scenario: 迟到的下层句柄调用

- **GIVEN** 插件代码保存了一个已经结束的会话句柄
- **WHEN** 它在会话 epoch 失效后调用该句柄
- **THEN** 平台 SHALL 拒绝调用并返回 `SCOPE_EXPIRED`
- **AND** 平台注册表 SHALL NOT 因该引用继续持有已关闭会话

### Requirement: 运行事实由插件 owner 解释

组合根 SHALL 只向运行贡献提供领域无关的模型属性与宿主策略事实。插件 SHALL 在自己的 run contribution
中把这些事实原子物化为私有配置、扩展和动态提示词标志；组合根 SHALL NOT 重建插件私有配置。

#### Scenario: 两个插件解释同一模型窗口

- **GIVEN** 当前模型档案声明了正整数上下文窗口
- **WHEN** Context 与 Memory 的运行贡献分别物化
- **THEN** 两者 SHALL 读取同一 `PluginRunContext.model.contextWindowTokens` 事实
- **AND** Context SHALL 自己决定 configured/assumed 与自动改写策略
- **AND** Memory SHALL 只把真实正整数窗口投影到自己的配置口袋
- **AND** Host 与 CLI SHALL NOT 写入任一插件的专用窗口字段

#### Scenario: 动态提示词标志试图接管组合根保留名

- **GIVEN** 插件在 prompt contribution 中声明了组合根已有的静态标志名
- **WHEN** 运行时合并 catalog 与本轮动态标志
- **THEN** 组合根 SHALL 在模型请求前以 `PLUGIN_PROMPT_FLAG_OWNER_CONFLICT` fail-closed
- **AND** SHALL NOT 依赖对象展开顺序选择静态值或插件值
- **AND** 未接纳声明 SHALL NOT 写入 retained owner 表或工作区提示词快照
- **AND** 冲突 owner 被撤销后，下一轮 SHALL 不经宿主重启即可恢复

### Requirement: 原子激活与故障隔离

单个插件激活 SHALL 是原子事务。一个插件失败 SHALL NOT 阻止与其无依赖关系的插件激活。

#### Scenario: 可选插件失败

- **GIVEN** 插件 A 激活失败且插件 B 不依赖 A
- **WHEN** 启动图执行完成
- **THEN** A SHALL 标记为失败且无残留贡献
- **AND** B SHALL 保持激活
- **AND** 诊断 SHALL 记录失败阶段与可操作恢复建议

#### Scenario: 依赖插件失败

- **GIVEN** 插件 C 硬依赖激活失败的 A
- **WHEN** 启动图继续执行
- **THEN** C SHALL 不执行入口代码
- **AND** SHALL 标记为依赖失败

### Requirement: 通用控制面

宿主 SHALL 提供与插件 id 无关的控制操作：列出、启用、禁用、授权、撤权、移除、调用贡献和订阅贡献事件。新增插件 SHALL NOT 增加专用 RPC。

#### Scenario: 禁用正在工作的插件

- **GIVEN** 插件存在在途调用
- **WHEN** 用户禁用该插件
- **THEN** 宿主 SHALL 先递增 generation 使旧句柄失效，再进入 draining 状态
- **AND** SHALL 按插件声明与宿主策略等待或取消在途调用
- **AND** deadline 前完成时 SHALL 撤销全部非持久贡献并持久化禁用状态
- **AND** deadline 超时 SHALL 进入 `disabled-with-leaks` 或记录 `outcome-unknown`，不得无限等待

#### Scenario: 调用插件贡献

- **GIVEN** app 持有宿主签发的贡献句柄
- **WHEN** app 通过通用控制面调用该句柄
- **THEN** 宿主 SHALL 校验插件状态、权限、作用域、参数 schema 和取消信号
- **AND** SHALL NOT 暴露插件内部模块地址

### Requirement: 配置与模型绑定归属插件

插件 SHALL 在 manifest 声明自己的配置 schema 资产、缺省值、版本和模型绑定槽，并可声明与
`runtime.entry` 分离的受限 `migration.entry`。host SHALL 通用地存取与校验这些文档，不得维护插件
字段白名单；插件 disabled 不阻止已授信迁移入口运行，未授信 installed 插件不得运行迁移代码。

#### Scenario: 新增模型绑定槽

- **GIVEN** 新插件 manifest 声明一个模型绑定槽
- **WHEN** 插件启用
- **THEN** host SHALL 依据通用 schema 提供读取、更新和有效性诊断
- **AND** SHALL NOT 修改中心模型配置类型或 host 条件分支

#### Scenario: 配置凭据与普通字段分离

- **GIVEN** manifest schema 声明一个 `x-topos-secretSlot`
- **WHEN** management client 读取配置
- **THEN** host SHALL 只返回普通字段与 secret status，不返回 secret 明文或占位值
- **AND** 普通配置 SHALL 通过带版本的 path patch 更新，不能整文档覆盖 secret
- **AND** secret SHALL 只支持 set、clear 与 status，且该管理面在 trusted-but-disabled 时可用

### Requirement: 模型可见内容可重建

插件贡献的任何模型可见内容 SHALL 先成为会话事实，再由投影生成模型输入。host SHALL NOT 在投影阶段为插件凭空包裹文本。

#### Scenario: 插件注入提示词节

- **GIVEN** 插件准备向下一次模型请求贡献提示词节
- **WHEN** 请求被构建
- **THEN** 节标题、边界和正文 SHALL 已存在于可持久化事件中
- **AND** 重放会话 SHALL 生成字节等价的模型可见内容

#### Scenario: 插件停用后重放新事件

- **GIVEN** 每个插件事件写入时已封存版本化 `modelProjection = operation | none`
- **WHEN** 插件停用或卸载后重放会话
- **THEN** core SHALL 只使用事件内完整 `system | message | replace | slot` operation 或 none 判定重建模型输入
- **AND** replace/maskBoundary、slot 替换或清空、audience 与 tool-call deferral SHALL 与迁移前等价
- **AND** SHALL NOT 调用插件 projector 或因插件缺席省略内容

#### Scenario: 迁移后继续写冻结 v1 事件

- **GIVEN** 插件仍需产生一个 event value bytes 已冻结的 v1 事件
- **WHEN** 受控会话写入管线追加该事件
- **THEN** 事件 value SHALL 与迁移前逐字节相同且不内联 model/UI 新字段
- **AND** 管线 SHALL 在取得 target seq 后追加绑定 seq 与 event digest 的通用 materialization receipts
- **AND** receipts 持久成功前 SHALL NOT 发起依赖该事件的模型请求

#### Scenario: 冻结事件已写而 receipt 写入失败

- **GIVEN** 原冻结事件 append 成功但后续 materialization append 失败
- **WHEN** run 尝试继续
- **THEN** 会话 SHALL 进入 `projection-pending` 并停止模型侧推进
- **AND** 原事件 SHALL NOT 被删除、改写或用仅内存 projector 临时放行
- **AND** 恢复器 SHALL 按 target seq 与 event digest 幂等补齐 receipt 后才允许继续

#### Scenario: live subscriber 不提前看到冻结事件

- **GIVEN** 冻结事件原 value 已持久化但 model/UI receipts 尚未全部持久化
- **WHEN** 当前 SessionLog publication path 准备派发 appended 通知
- **THEN** publication gate SHALL NOT 向 app/live subscriber 发布该事件或推进 cursor 越过它
- **AND** SHALL 只暴露通用 conversation-level `materialization-pending` 状态
- **WHEN** 恢复器补齐全部 receipts
- **THEN** 原事件与 receipts SHALL 作为一个连续 publication batch 发布，transcript 直接使用最终 uiPresentation
- **AND** SHALL NOT 要求 app 用旧事件名 switch 区分 none 与 pending

#### Scenario: 旧事件完成追加式物化

- **GIVEN** 历史插件事件没有内嵌 model projection operation
- **WHEN** 插件 compat entry 为该插件的每个旧事件追加 `projection.materialized(operation|none)` 事件
- **THEN** 通用 replay SHALL 在原事件序号位置使用物化判定
- **AND** 物化事件 SHALL NOT 在日志尾部再次进入模型上下文

#### Scenario: 旧事件尚未物化且 compat 缺失

- **GIVEN** 会话含 core 不认识且没有逐事件 materialization 的旧事件
- **AND** 对应 compat capsule 不可用或不受信
- **WHEN** 用户尝试继续该会话
- **THEN** 运行 SHALL fail-closed
- **AND** 若通用 legacy ownership tombstone 已记录 owner，诊断 SHALL 指出所需插件与 compat capsule digest
- **AND** 若该事件类型从未登记 owner，诊断 SHALL 只指出 unknown event type 与需要受信 capsule，
  SHALL NOT 由 core/host 静态表猜 package
- **AND** SHALL NOT 猜测该事件非模型可见或以忽略它的方式继续

#### Scenario: 两个 compat manifest 声明同一旧事件

- **GIVEN** 权威 ownership claim 已绑定某精确事件名的 owner 与 compat digest
- **AND** 两个候选 manifest 都声明该事件，但至少一个 owner/digest 与 claim 不符
- **WHEN** manifest 与已导入索引对账
- **THEN** 不匹配候选 SHALL incompatible 且不得执行 compat entry
- **AND** SHALL NOT 按来源、版本或发现顺序选择 owner

#### Scenario: 卸载旧 owner 后才导入历史日志

- **GIVEN** 插件 A 的 legacy event ownership 已持久化，当前已知会话均物化且 A 后来卸载
- **AND** 插件 B 试图声明同一裸 v1 event type
- **WHEN** 系统发现 B 或以后从备份导入一份未物化旧日志
- **THEN** append-only tombstone SHALL 拒绝 B 认领该类型
- **AND** 导入诊断 SHALL 只接受 A 绑定的 compat digest/version 或显式字节等价认证的同-owner digest
- **AND** SHALL NOT 因当前引用计数为零而重解释历史

#### Scenario: fresh install 先看到错误插件再导入旧日志

- **GIVEN** fresh profile 尚无本地 tombstone
- **AND** 插件 B 自报拥有发行 legacy catalog 中属于 A 的 frozen event type/tool id
- **WHEN** 系统启动并随后导入 A 的旧会话
- **THEN** 系统 SHALL 在 installed discovery 前先验证并导入发行签名 ownership claims
- **AND** B SHALL 被拒绝提供该 compat/materializer
- **AND** 导入 SHALL 只接受 A 绑定的 capsule digest，且结果不取决于安装顺序

#### Scenario: 导入没有 ownership proof 的第三方旧日志

- **GIVEN** 裸 legacy type/tool id 不在发行 catalog，导出物也没有可验证 ownership proof
- **WHEN** fresh profile 导入日志且某 installed 插件自报 owner
- **THEN** 系统 SHALL 保持 unknown/fail-closed
- **AND** 用户批准 installed 插件 SHALL NOT 被当成历史所有权证明

#### Scenario: 卸载插件后另一插件复用 legacy tool id

- **GIVEN** 插件 A 的 tool id 出现在没有 owner/presentation snapshot 的冻结 tool call/result，且 ownership tombstone 已持久化
- **AND** A 卸载后插件 B 声明同一 tool id
- **WHEN** catalog 激活 B 或以后导入 A 的旧工具日志
- **THEN** 系统 SHALL 拒绝 B 认领该 legacy tool id
- **AND** 历史 UI 物化 SHALL 只接受 A 绑定的 presentation compat digest
- **AND** core 平台工具 SHALL 以 platform owner 参与同一冲突规则

#### Scenario: 同一旧事件出现冲突物化

- **GIVEN** 同一 `{sessionId, targetSeq, targetEventDigest}` 出现两个 canonical bytes 不同的 materialization
- **WHEN** core 建立通用物化索引
- **THEN** 会话 SHALL 以 `PROJECTION_MATERIALIZATION_CONFLICT` fail-closed
- **AND** SHALL NOT 按追加顺序、projector 版本或插件启用状态选择赢家

#### Scenario: fork 导致事件序号变化

- **GIVEN** 父会话含冻结插件事件及绑定父 session/seq 的 materialization receipts
- **WHEN** fork 在子日志插入 `session.forked` 并复制事实
- **THEN** 通用会话层 SHALL 重绑定 receipt 的 child session/target seq
- **AND** operation 的 `replace.replacesThroughSeq` 等 seq-bearing 字段 SHALL 按完整 parent→child mapping 重基准化
- **AND** role/content/slot/audience/none、uiPresentation 与 compat digest SHALL 不变
- **AND** 冻结插件事件 value bytes SHALL 不变
- **AND** 任一映射缺口、重复 target 或 digest 不符 SHALL 使 fork fail-closed

#### Scenario: fork 包含 compaction replace

- **GIVEN** 父会话的 materialized compaction operation 替换到 parent seq 90
- **AND** fork 插入新记录导致对应 child boundary 不再是 90
- **WHEN** 子会话重放模型历史与计算 mask boundary
- **THEN** replace SHALL 使用映射后的 child seq，而不是复制父数值
- **AND** 父/子在派生点的模型可见内容与遮蔽语义 SHALL 等价

### Requirement: 通用原生能力代理

桌面壳 SHALL 以稳定平台能力和最小权限句柄对插件提供原生功能。Tauri command、事件名和初始化逻辑 SHALL NOT 表达具体插件业务。

#### Scenario: 插件请求原生能力

- **GIVEN** 插件已获一项原生能力授权
- **WHEN** 插件通过代理调用该能力
- **THEN** 代理 SHALL 校验调用方、参数、作用域、取消与超时
- **AND** SHALL 只返回该能力 schema 允许的数据

#### Scenario: 插件权限被撤销

- **GIVEN** 插件持有旧能力句柄
- **WHEN** 用户撤销权限或禁用插件
- **THEN** 旧句柄的后续调用 SHALL 被拒绝
- **AND** desktop SHALL 无需为该插件执行专用清理分支

### Requirement: 身份无关的长进程监督

host 组合根 SHALL 用 identity-neutral Node process backend 提供 node-api 定义的长进程/双向 stdio
capability，句柄 SHALL 按插件与 scope 归属。它 SHALL NOT 复用一次性且穿 agent sandbox 的
`exec.runner`，也 SHALL NOT 新增 core seam。类型和实现 SHALL NOT 由 external-agent、MCP 或
desktop-pet 任一消费插件拥有。

#### Scenario: 三个独立插件消费同一 supervisor

- **GIVEN** MCP 启动 stdio server、external-agent 启动 agent process、desktop-pet 启动签名 companion
- **WHEN** 三者通过 process capability 创建 scoped handle
- **THEN** host SHALL 使用同一身份无关实现处理 stdio、信号、健康、取消与回收
- **AND** host SHALL NOT import 三个插件的类型或按 plugin id 分支
- **AND** 任一插件 generation 结束 SHALL 只终止其拥有的进程

### Requirement: 本地与远程 host 使用同一协议

app SHALL 能通过同一版本化 client protocol 连接桌面 local-host 或网页 remote-host。插件发现、控制、
配置、事件和 surface 语义 SHALL 不因 host 位置变化而变化。

#### Scenario: 桌面连接本地 sidecar

- **GIVEN** 桌面壳启动了 local-host
- **WHEN** app 建立连接
- **THEN** local-host SHALL 只监听 loopback 随机端口
- **AND** app SHALL 使用单次、短期、绑定桌面实例的票据完成握手
- **AND** app SHALL NOT 通过 Tauri 注入取得插件领域能力

#### Scenario: 网页连接远程 host

- **GIVEN** app 运行在普通浏览器
- **WHEN** 它连接 remote-host
- **THEN** 连接 SHALL 使用 TLS、用户身份和 origin 校验
- **AND** SHALL NOT 在 URL 中传递长期凭据
- **AND** 成功协商后 SHALL 使用与 local-host 相同的插件控制与 surface 协议

#### Scenario: 重连使旧句柄失效

- **GIVEN** app 与 host 的连接已经断开
- **WHEN** app 重新连接成功
- **THEN** host SHALL 重新签发 control、surface 与 native 能力句柄
- **AND** 旧连接签发的句柄 SHALL 被拒绝

### Requirement: 完整运行时需要 host

完整 Topos SHALL 由 local-host 或 remote-host 提供 agent runtime。browser-only agent runtime 不属于
本 change，且 SHALL NOT 被宣称为已由本架构提供。

#### Scenario: 网页没有配置 remote-host

- **GIVEN** app 运行在普通浏览器且没有可用 remote-host
- **WHEN** 用户尝试进入 agent 功能
- **THEN** app SHALL 明确要求连接 host 服务
- **AND** SHALL NOT 用浏览器存储、Web Worker 或客户端密钥冒充完整运行时

#### Scenario: 远程 host 提供完整能力

- **GIVEN** 网页 app 连接的 remote-host 满足插件声明的平台能力
- **WHEN** 插件激活
- **THEN** 插件 SHALL 使用 host 提供的受限接缝
- **AND** SHALL 不知道或依赖 app 是否运行在桌面 webview

### Requirement: 旧配置可恢复迁移 saga

系统 SHALL 幂等迁移旧 capability 偏好、`topos.*` 配置、模型绑定、专用文档和界面偏好。迁移失败
SHALL 保留旧数据与已提交逐源 receipt，且曾停用的插件 SHALL NOT 因升级重新启用。系统 SHALL NOT
宣称跨 DocStore、用户配置与浏览器 localStorage 存在全局原子事务。

#### Scenario: 迁移停用偏好

- **GIVEN** `capabilities/disabled.json` 记录旧短 id `memory`
- **WHEN** 统一插件运行时首次启动
- **THEN** 迁移器 SHALL 把它映射到 `@topos/plugin-memory`
- **AND** 新插件状态 SHALL 保持 disabled
- **AND** 重复启动 SHALL NOT 重复或改变该迁移结果

#### Scenario: 配置迁移失败

- **GIVEN** 插件旧配置无法通过新 schema 或迁移函数失败
- **WHEN** 可恢复迁移 saga 在某个数据源提交前失败
- **THEN** 旧文档 SHALL 原样保留
- **AND** 当前数据源目标 SHALL NOT 出现部分写入
- **AND** 已提交数据源 SHALL 保留输入摘要与 source receipt，重启后 SHALL 从下一未完成步骤续跑
- **AND** 插件 SHALL 进入 `migration-pending` 或 degraded 并给出恢复步骤

#### Scenario: disabled 插件执行独立迁移入口

- **GIVEN** bundled 插件已受信但用户将其保持 disabled
- **AND** manifest 声明 `migration.entry` 与有限 `legacySources`
- **WHEN** host 执行升级迁移
- **THEN** SHALL 只给迁移入口可读旧源与写目标的 `MigrationContext`
- **AND** SHALL NOT 调用 runtime `activate()` 或提供工具、网络、后台任务与 AppEffect
- **AND** 迁移结果 SHALL NOT 把插件改为 enabled

#### Scenario: app-local 数据尚不可用

- **GIVEN** 插件声明一个必需的浏览器 localStorage 旧源
- **AND** 当前没有 app 连接 host
- **WHEN** host 恢复迁移 saga
- **THEN** 插件 SHALL 保持 `migration-pending` 且行为 activation 被阻断
- **WHEN** app 以后通过通用 legacy-import 协议提交 source id、摘要与值
- **THEN** host SHALL 返回并持久化 source receipt 后继续 saga
- **AND** app SHALL NOT 在 receipt 前把旧源标记为已导入

#### Scenario: 迁移旧 MCP 或消息渠道凭据

- **GIVEN** 插件声明的旧数据源含凭据，且新 schema 声明对应 secret slot
- **WHEN** 受限 migration entry 返回普通目标文档与 `secretWrites[{declaredSlotId,value}]`
- **THEN** host SHALL 把普通字段写入插件 config，把归并后的 secret 以 migration/plugin/slot/plan digest 幂等键写入通用 vault
- **AND** source/总 receipt SHALL 只记录 slot、vault version 与内部 keyed fingerprint，不含 secret 明文
- **AND** host SHALL NOT 硬编码 MCP、channel 或任何旧字段名

#### Scenario: secret 已写入但 receipt 前崩溃

- **GIVEN** 某 migration secretWrite 已在 vault 原子成功，但 source receipt 尚未持久化
- **WHEN** saga 重启并重跑同一 migration/plugin/slot/plan digest
- **THEN** vault SHALL 识别同一幂等键并返回既有版本
- **AND** 旧数据源 SHALL 在总 receipt 前保持可恢复，不得提前清除凭据

#### Scenario: 两个旧源写入同一 secret slot

- **GIVEN** 完整 migration plan 中两个 legacySources 都向同一 `{pluginId,slotId}` 写 secret
- **WHEN** host 在任何目标提交前归并写集合
- **THEN** keyed fingerprint 相同的值 SHALL 合并为一次 target write
- **AND** fingerprint 不同 SHALL 以 `MIGRATION_TARGET_CONFLICT` 保持 pending/fail-closed
- **AND** SHALL NOT 按 source 枚举、receipt 或重试顺序 last-write-wins
- **AND** 普通目标文档的同一 `{targetDoc,path}` 冲突 SHALL 使用相同规则

#### Scenario: CLI 子集先迁移共享 disabled 文档

- **GIVEN** `capabilities/disabled.json` 同时含插件 A 与 B 的旧 id
- **AND** CLI profile 当前只迁移 A，desktop profile 稍后才会迁移 B
- **WHEN** A 的迁移完成并进入 cleanup 阶段
- **THEN** coordinator SHALL 只以 field/member patch 处理 A 已声明 selector
- **AND** B 的成员 SHALL 因发行 ownership catalog 中仍有未完成 consumer claim 而保留
- **AND** desktop 后续迁移 B SHALL 仍能保持其 disabled 偏好

#### Scenario: 两个进程并发清理同一共享文档

- **GIVEN** CLI 与 desktop 基于同一旧 source digest 分别计划清理互不相同的 selector
- **WHEN** 两个 migration coordinator 并发提交
- **THEN** cross-process lock 或 digest/version CAS SHALL 串行化写入
- **AND** 后提交者 SHALL 重读并合并最新文档后再验证自己的 selector
- **AND** SHALL NOT 用旧 snapshot 覆盖先提交者或删除未知字段
- **AND** 后端无安全互斥/CAS 时迁移 SHALL pending，而不是 last-write-wins

### Requirement: host 到 app 的通用 effect 端口

host 侧插件 SHALL 能通过 generation 与连接 epoch 绑定的 `AppEffectPort` 发布已声明、已授权的通用
app effect，而不依赖 surface 打开或取得 app transport。app SHALL 按 effect kind 而非 plugin id 处理。

#### Scenario: 无客户端时发布 desired state

- **GIVEN** app-theme 插件发布新的主题 desired state
- **AND** 当前没有已连接 app
- **WHEN** 稍后一个支持该 effect 的 app 完成握手
- **THEN** host SHALL 重放该插件 generation 的最新 desired state
- **AND** app ack 前 host SHALL NOT 把它记为已应用

#### Scenario: command 在多窗口执行

- **GIVEN** automation 插件发布带幂等键、TTL 和 `active-window` 策略的通知 command
- **WHEN** 多个 app 窗口已连接
- **THEN** host SHALL 只投递给权威 active-window handle
- **AND** 重投 SHALL 保持同一幂等键
- **AND** 只有匹配 generation 与 connection epoch 的 ack SHALL 被接纳

#### Scenario: 插件停用后迟到 effect

- **GIVEN** app-theme 插件的旧 generation 已被禁用
- **WHEN** app 收到或确认旧 `appearance.apply-theme` effect
- **THEN** host 与 app SHALL 拒绝该 effect/ack
- **AND** SHALL NOT 恢复已停用 generation 的主题状态

#### Scenario: 用户明确保留插件产生的主题

- **GIVEN** app-theme 插件应用了一个 plugin-owned 主题
- **WHEN** 用户明确把该主题保存为自己的主题
- **THEN** app SHALL 写入独立 user-owned 偏好并确认所有权转移
- **AND** 插件停用 MAY 保留该用户状态
- **AND** 未发生明确转移时插件停用 SHALL 恢复此前 user-owned 主题
