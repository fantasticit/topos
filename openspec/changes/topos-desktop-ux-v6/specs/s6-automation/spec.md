# S6 自动化、消息渠道、定义与日历贡献

2026-11-26。阶段一能力规格，待指挥审阅；不是实施回执。新增能力项共两项：C19、C10 的定义端。自动化、定义表单与日历复用既有机制。

## 1. 范围、依据与证据边界

### 1.1 范围

- 本阶段只新增本文，不改产品、公共协议、依赖、锁文件或其他文档，不运行测试、构建、`boundary confirm`、`run check`，不提交或推送。阶段二实施后再写 `slices/s6.md`，不能把本阶段调查当成产品验收。
- 本片主场景为 48、49、58、59、100、141；127–128 属 S4，只由本片提供 C10 公开定义端。自动化诊断的 `src/node/diagnostics/**` 与 `src/surface/diagnostics/**` 属 S9。
- 遵守本 change 的 `design.md`、`gap-analysis.md` §3/§4、`cindy-capability-research.md` 及仓库的架构、插件边界、测试、UX、措辞和主题规则。下文明确区分现状与拟新增契约。
- 依赖 S1a 的主题 token、设置壳注册、集合壳、控件与浮层、任务壳挂载点、背景合成原语；接口以待合入的 `slices/s1-interfaces.md` 为准，不另设替代品。当前 worktree 尚无该接口文档。
- 外部服务只规划明确的未连接/不可用态；本机凭据配置、摘要策略和受控适配器可以形成验收闭环，不建设官方机器人服务，不以保存配置冒充连接或第三方投递成功。既有连接、凭据与历史数据不因界面重构被清空。

### 1.2 图稿与原型

设计包 D 为 `/Users/custw/.codex/visualizations/2026/11/26/01a217be-d968-7693-9c3e-0554bec6c431/meyli-topos-ux-v6/`。已读取 `assets/v6/routes.csv`，并直接看过本片六个场景的 `assets/v6/frames/{light,dark}-NNN.png`，共十二张。此六组编号没有另带窄窗/长图后缀的文件；窄窗仍须阶段二实测。

字段与交互依据 `assets/v6/{shell,journey-pages,settings-dialogs,ux6-system-pages,ux6-dialogs,app}.js`：自动化列表详情与创建、智能体卡片和新建表单、月历/事项列表、消息渠道配置与通知范围。原型查询参数只用于评审定位，不作为生产协议或授权。样本名称、日期、执行记录、模型、渠道、版本均不写入产品数据。

design.md 的口径裁决中，本片与 146 相交：自动操作页由 S8 汇集自动归档及计划任务入口，S6 只提供真实计划任务导航，不实现 computer-use。金额预算、导入、隐私屏均不归本片，不复制它们在原型公共侧栏中的样本文字。

### 1.3 Topos 现状证据

路径相对仓库根；以下是源码事实，不是运行结论。

| 证据路径与符号                                                                                                                      | 已确认事实、对规格的影响                                                                                                                                                                               |
| ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `packages/topos-plugin-automation/src/types.ts`、`task-doc.ts`、`schedule.ts`                                                       | `AutomationTask` 已有工作区、模型、召唤、计划、IANA 时区、预批准权限、networkRead、可选 deliveryTarget。触发为 calendar/interval/once；运行记录为 claimed/succeeded/failed/skipped。不可把认领当完成。 |
| 同包 `src/node/{store,user-data,delivery}.ts`                                                                                       | 用户级任务文档走 userDataDocKey，运行记录走 EventStore，目录来自用户 dataDir；已有写入互斥接缝。结果投递走可选 peer 的 delivery.register/cancel；指定必需投递目标且渠道不可用时，运行前明确失败。      |
| `packages/topos-plugin-assistant-channels/src/{types,store,delivery-control,channel-runtime,engine-state,outbox,engine-records}.ts` | 已有适配目录、连接、凭据、绑定、持久队列、重试与恢复。待投递按 inputId 散列登记；deliverPending 发 outcome.text，是正文投递。重启时 sending 变 uncertain。                                             |
| `packages/topos-plugin-node-api/src/input-outcome.ts`                                                                               | PlatformInputOutcome 仅有 seen/settled/text/attachments；projectInputOutcome 将非 ok 终态转换为 failureText，没有返回结构化终态，不能通过正文可靠区分失败、取消、中断。                                |
| 同包 `src/index.ts` 的 PluginAgentAccess、`peer-access.ts`                                                                          | 已有 readInputOutcome 和实时 subscribe；后者本身不是持久游标。peer 调用校验调用方 manifest 依赖及目标 controls，目标不活跃或换代时拒绝，允许传 AbortSignal。                                           |
| `packages/topos-plugin-team/src/agent-profile.ts`、`src/node/{agent-control,agent-profile-source,control-workspace,source}.ts`      | 档案已有身份、指令、工具、权限与运行时。旧档案沿 scope 路径定位 agents 下 JSON，save 用 writeFileAtomic；团队路径经 scope.paths.dataDir('teams')。本片不迁移旧档案。                                   |
| 同包 `src/node/summon-catalog.ts` 的 personaOfProfile/resolutionOfProfile、`src/node/runtime-facts.ts`                              | 自建内置定义目前投影指令与工具；外部运行时走接管路径。未见技能引用消费。团队与自建定义同名时团队优先，引用目标不能只按名字猜。                                                                         |
| `packages/topos-plugin-skill/src/management-control.ts`                                                                             | 已有技能管理、读写、作用域与启停，但不能据此断言已有固定来源版本引用。内容、安装、克隆及解析归 S4。                                                                                                    |
| `packages/topos-plugin-calendar/src/types.ts`、`src/node/{store,validation}.ts`、`src/surface/ui/CalendarPage.tsx`                  | CalendarItem、revision、提醒回执、月/列表/日视图已有；同步来源事项拒绝本地修改/删除。                                                                                                                  |
| 四个所属包 `package.json` 与 `src/plugin.ts`                                                                                        | surface、control、后台机制由各自插件声明/注册。平台只挂通用贡献，不新增插件专属路由表、字段或分支。                                                                                                    |

### 1.4 Cindy 对标

已读 change 下机制摘要，并直接核对只读参考仓 `/tmp/topos-cindy-ux-reference/apps/desktop/src/renderer/components/settings/`：

- `ImBotSection.tsx`：官方、个人自配、插件入口分区；个人渠道独立管理 Agent/模型/凭据，插件入口随已启用贡献出现，本地模式不显示官方分区。
- `ImChannelSettingsCard.tsx`：行摘要保留传输状态和 Agent/模型路由，头部开关与展开按钮独立。Cindy 组内单展开；Topos 保留摘要与独立操作，凭据进入专门编辑面，不照抄用折叠隐藏大量内容。
- `FeishuBotNotificationSection.tsx`：生命周期公告与会话通知分开，后者要求 owner 绑定，未绑定时复位。Topos 对应地区分策略、认证健康与明确目标，不以“已存凭据”等同“可投递”。

未找到足以证明 Cindy 存在 C10 同形公开 peer 协议的证据，也未证明 Cindy 具有下述幂等/崩溃保证；这些是依据 Topos 边界提出的方案，不归为 Cindy 事实。

## 2. 场景清单与图稿偏离

下表包简称均指 `packages/topos-plugin-<简称>/`。页面由插件贡献；D 中的评审 URL 不硬编码到平台。

| 场景 id            | 对应页面/组件                                                                                                   | 保留、偏离与理由                                                                                                                                                                                                               |
| ------------------ | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 48 自动化·列表详情 | automation `src/surface/ui/AutomationPane.tsx`；拟抽 `AutomationDetail.tsx`                                     | 保留列表/详情、执行规则、最近运行、运行一次/编辑/停用。数量、下次运行、记录、任务链接来自真实数据，不创建两条样本。补充服务状态与错过不补跑说明；不能把调度成功当实际任务成功。窄窗选择详情后可返回列表。                      |
| 49 自动化·创建     | automation `src/surface/ui/{AutomationEditor,AutomationCompose,AutomationSettings}.tsx`                         | 保留标题、内容、工作区/模型、计划与提交/取消。没有独立脚本执行类型契约，移除原型“脚本”选项，不新增脚本调度器。运行方式只显示既有真实机制；保留时区、权限、网络读取授权，不能按原型简化成仅“本地时区”。通知授权独立于执行授权。 |
| 58 智能体          | team `src/surface/{CollaborationPane,CatalogViews}.tsx`                                                         | 依赖 S1a 集合壳；展示真实定义，移除三张样本定义。默认入口只来自实际贡献；既有 Agent 小队与运行时入口保持可达。开始任务必须携带真实召唤身份，不能只跳空白页。                                                                   |
| 59 日历            | calendar `src/surface/ui/{CalendarPage,CalendarMonth,CalendarItems,CalendarEditor}.tsx`                         | 保留月历/事项列表与新建；真实时钟决定月份/今日，不固化 2026 年 11 月与两条样本事项。保留已有日视图、完成/提醒和来源只读边界。外部同步只做真实未连接/不可用与本地配置。                                                         |
| 100 新建智能体     | team `src/surface/{AgentEditor,AgentDialogs}.tsx`、`agent-form.ts`                                              | 保留名称、工作指令及当前工作区范围。内置 runtime 没有独立档案模型覆盖，显示实际继承模型及可用配置入口；仅既有支持覆盖的 runtime 接受对应字段，不保存“深度推理模型”样本。既有工具、权限与运行时限制必须保留。                   |
| 141 设置·消息渠道  | assistant-channels `src/surface/ui/{ConnectorCenter,ChannelPreferences}.tsx`；拟增 `ChannelSummarySettings.tsx` | 依赖 S1a 设置壳注册。渠道行来自实际目录/连接，替换固定“工作通知”。无适配器/凭据显示未连接；配置字段来自提供方，不保存无法解释的通用密码。摘要默认关，真实保存后更新，正文与附件不随开关授权。                                  |

### 2.1 跨场景交互与视觉约束

- 覆盖读取中、空、未连接、读取失败、保存失败、取消、能力移除；失败保留草稿并给真实可执行下一步。所有成功回执来自持久化结果。
- 依赖 S1a 集合壳与浮层原语：窄窗不挤成不可用多列，正文局部滚动，提交/取消可达；Esc 先退最上层，焦点归触发项。工作区切换后旧异步回执不能落到新工作区。
- 依赖 S1a token 与背景合成原语；共同祖先只画一次工作纸，浮层实色，减少透明时不依赖模糊。亮暗不另建色表；异常状态用文字/形状区分，不只靠颜色。
- 状态只用一份投影；正常成功不重复贴标记。开合锚点、点击前/过渡中/展开三帧与减少动态效果静态版沿 S1a 原语；原型未覆盖的失败/取消态，阶段二实现前补事前图证。

## 3. C19 消息渠道与完成/失败摘要通知

### 3.1 Owner、作用域、数据形状

策略、聚合与回执归 `@topos/plugin-assistant-channels`；认证、传输与供应商错误归已装配适配插件。平台/宿主只提供通用终态事实，不识别渠道策略。已有具体适配包无协议缺口则不改；第三方实际授权/投递不纳入本轮成功声明。

策略归当前用户，显式限制一个工作区和现有 binding，不默认跨所有工作区。会话/input/run 身份用于溯源，不能按标题合并。

```ts
interface SummaryPolicy {
  id: string;
  revision: number;
  workspaceId: string;
  bindingId: string;
  enabled: boolean;
  events: readonly ('completed' | 'failed')[];
  content: 'status-only';
  createdAt: number;
  updatedAt: number;
}
interface SummarySource {
  policyId: string;
  workspaceId: string;
  sessionId: string;
  inputId: string;
  runId?: string;
}
interface SummaryTerminal {
  source: SummarySource;
  outcome: 'completed' | 'failed' | 'cancelled' | 'interrupted';
  settledAt?: number;
}
interface SummaryReceipt {
  deliveryId: string;
  terminal: SummaryTerminal;
  policyRevision: number;
  state:
    | 'pending'
    | 'sending'
    | 'accepted'
    | 'uncertain'
    | 'failed'
    | 'waiting-user'
    | 'cancelled'
    | 'paused';
  reasonCode?: string;
}
```

外发载荷仅允许状态及可信结束时间；不能取得真实结束时间则省略时间，不拿观察时刻代替。内部 source 留本地，不外发提示词、任务标题、正文、原始错误、路径、文件名、凭据、附件或签名 URL。首期不新增正文/附件授权机制；已有明确正文投递保持独立，不受摘要开关扩大授权。

取消/中断留作事实但不匹配完成/失败订阅；待确认不等于失败。禁止比较 failureText 或正文猜终态。

### 3.2 存储、公开操作与兼容

- 拟增 `userDataDocKey(userId,'connectors','summary-policies.json')`，JSON 为 `{version:1,policies:SummaryPolicy[]}`。缺文件为空且默认关，损坏/未知主版本拒绝覆盖。owner 串行读改写并验证 revision，使用 DocStore 原子写；不宣称跨进程 CAS。
- 拟增 `connector.summary.list/save/remove` controls。userId 仅取 context；工作区经公开端口验证，binding、connection 与工作区一致，发送能力及目标授权同时成立。save 返回真实 revision；无凭据不报已连接。remove 注销策略及其未发摘要。
- 拟增 peer-only `connector.summary.register/cancel`，供有真实输入身份的调用方登记/撤销 SummarySource。调用方声明渠道插件可选依赖，经 peers.call 并传 AbortSignal。注册必须验证策略与来源归属，不能仅凭任意客户端传来的标识发送。
- 待观察来源使用本 owner 的 `userDataDocKey(userId,'connectors','summary-sources',<hash>+'.json')`，版本化 JSON。hash 输入为用户/策略/工作区/会话/input 的规范元组；与已有 results 下正文登记分开，不能覆盖按 inputId 单键保存的旧结果请求。
- 继续使用 `connectors/state.json` 的 deliveries。拟增可选 summary 元数据，存 terminal/policyRevision；旧投递无该字段保持旧语义。策略正文不存凭据；凭据继续走现有 credential-control/ConnectorStore，不新增浏览器持久化副本。
- 同一来源的 deliveryId 稳定，策略 revision 变化不生成第二份同输入摘要。outbox 接纳、source 元数据和去重在同一次 ConnectorStore.update 中持久化；提交队列后才删除待观察来源。中间崩溃重读仍命中同一 deliveryId。发送前必须已有持久化队列。

### 3.3 入口、状态机与恢复

真实入口：设置贡献“消息渠道” → 选择实际连接/会话与工作区 → 选择完成/失败 → 保存。未有可用目标时不能形成有效订阅；外部连接保持真实未连接态。

调用链：真实输入创建方登记 source → 渠道后台读取公开终态 → 校验策略、绑定及作用域 → 受限摘要入 outbox → 现有 flush → 本地来源回执。自动化沿既有 dispatch/manual-run 接线，摘要与 delivery.register 的 result 正文路径分开；旧任务不静默迁移，不新建模型任务来生成摘要。普通任务覆盖依 §6.1 冻结的公共端口，不枚举平台日志目录。

策略状态为关闭 → 已保存启用 → 有效或目标不可用。停用/删除立即阻止新入队，注销 pending/paused/waiting-user；不声称能撤回 accepted。sending 遇停用/取消存在外部交付竞争，必须保留真实结果或 uncertain。

投递沿既有状态：pending → sending → accepted；可重试错误沿 deliveryAfterError 上限/退避，认证失效 waiting-user、暂停 paused、永久失败 failed、结果不明 uncertain。accepted 只代表适配器接受，不表示对方已读。重启 sending → uncertain，禁止自动重发；用户核对后走现有 retry。

终态读取失败保留来源记录并呈现原因；未结束继续等待，不能把空文本当成功。无适配器、凭据失效、send=false、目标删除、跨工作区或服务停用均不得发送。无目标任务继续本地执行；原本指定必需投递目标而渠道缺席时仍保留运行前失败语义。外部不保证恰好一次，发送成功但持久回执失败必须进入不确定处理。

### 3.4 跨切片接口与验收

S1 挂设置贡献；S2 提供真实任务定位，S7 系统通知与 S2 浮窗保持各自策略，渠道开关不自动关闭它们；S8 仅取得计划任务导航。通用终态接口由公共 owner 实现，S6 不在平台增添渠道专属代码。

行为验收清单：

1. 新用户及旧状态文件无策略时零发送；损坏文档不被默认值覆盖。
2. 用户与工作区隔离，另一工作区的同名任务/绑定不匹配；非法来源登记拒绝。
3. 完成/失败分别匹配，取消/中断/待确认/未结束不误发；改变正文不改变分类。
4. 在任务正文、错误及附件中放入敏感夹具，受控适配器实际载荷仍仅含状态与可用时间；source 留本地可查。
5. 重复终态、重启重放与策略更新不重复入队；不同 input 不互相吞掉；已有 result 登记不被摘要覆盖。
6. 停用/删除策略阻断新发送并注销未发队列，发送中竞争不报“已撤回”。
7. 注入入队前、发送中、发送后落盘失败：不重跑任务，uncertain 不自动重发，确认 retry 后才重发。
8. 目标删除、认证失效、适配器缺席、不支持主动发送分别降级；保存配置不变成已连接。
9. 从真实自动化 control 到登记、受控终态、outbox、受控适配器和来源回执贯通；旧正文路径行为不变。普通任务覆盖未接通须明确披露。

## 4. C10 定义引用公开 peer 端

### 4.1 Owner、语义与作用域

定义与引用 owner 为 `@topos/plugin-team`；内容、目录、安装、克隆和来源解析归 S4 的技能插件。引用不复制内容、不安装、不执行、不自动授权工具；克隆产生独立本地身份，引用原来源与引用克隆不能混为一条。

推荐首期目标为当前用户当前工作区可编辑、自建、内置 runtime 的 AgentProfile。只读包资产、小队和外部 runtime 不宣称“已应用”；扩展范围须指挥裁决。与团队同名被遮蔽的档案不能仅按 id 被当成可运行引用目标。

```ts
interface DefinitionSkillReference {
  referenceId: string;
  providerId: string;
  sourceId: string;
  version: string | null;
  digest: string;
  scope: 'user' | 'workspace';
  sourceWorkspaceId?: string;
  displayName: string;
  addedAt: number;
}
interface DefinitionReferences {
  version: 1;
  definitionId: string;
  revision: number;
  references: readonly DefinitionSkillReference[];
}
```

S4 冻结 sourceId 的稳定含义、digest 算法与规范化规则；真实版本不存在则 null，不用安装日期替代。workspace 来源必须属于目标工作区；user 来源仅限当前用户。不按 displayName 去重，不按名字回退同名的另一层来源。

### 4.2 存储与原子性

拟存于 `workspace.scope.paths.dataDir('teams')/definition-references/<definitionId>.json`，JSON 为 DefinitionReferences，使用现有 writeFileAtomic；manifest 补用途，不改变既有 agents 档案位置，不写技能键空间。

独立引用文档避免现有整档保存丢弃未知字段。缺文件为空，损坏/未知版本拒绝覆盖。写操作携 expectedRevision，以工作区+definitionId 的 owner 队列串行读改写并原子替换；冲突返回当前 revision 要求刷新，不假装文件原子替换就是跨进程 CAS。

定义保存、删除和引用变更共享 owner 互斥边界。删除先清引用再移除档案；任一步失败不报完整成功。崩溃可能留下仍存在但引用已清空的定义，重读后显示真实状态，不承诺跨文件事务。已删除定义的残留引用不得被同名新定义继承；正常入口重建前检查/清除残留。用户在应用外手工替换同 id 档案的世代识别没有现成保证，见 §6.2。

### 4.3 拟新增公开契约

| 方法                    | 输入 → 返回                                                                      | 语义                                                             |
| ----------------------- | -------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| team.references.targets | `{workspaceId}` → `{targets:[{definitionId,displayName,writable,revision}]}`     | 真实可编辑目标，排除只读、外部 runtime 与被同名团队遮蔽项。      |
| team.references.read    | `{workspaceId,definitionId}` → DefinitionReferences                              | 来源暂缺不删除已存引用。                                         |
| team.references.add     | `{workspaceId,definitionId,expectedRevision,reference}` → `{changed,document}`   | 同身份同 digest/version 幂等；同身份新版本不隐式升级，返回冲突。 |
| team.references.remove  | `{workspaceId,definitionId,expectedRevision,referenceId}` → `{changed,document}` | 只移除此定义引用，重复移除幂等，不卸载内容。                     |

referenceId 由 owner 按 provider/source/scope/来源工作区的稳定元组计算，不信客户端任意碰撞标识；addedAt 取 owner 时钟。目标定义从公开工作区句柄解析，userId 只取 context；校验安全路径段与字段闭集。同内容重复 add 或已不存在的 remove 可在核对目标归属后返回 changed=false，不因响应丢失后的旧 revision 制造假冲突；真正改变记录的请求必须匹配 expectedRevision。

manifest 声明 controls，plugin.ts 登记；add 为 peer-only 写入口，S4 节点入口先验证来源/digest/scope，再 peers.call，并声明对定义插件 required:false 的可选依赖。S6 不反向必需依赖 S4。未 import 对方类型时不增加静态包依赖；如需静态 import 必须声明依赖，不能以类型导入为由绕过锁文件约束，交指挥汇聚。

read/targets 可供所属定义页面调用；remove 只操作 owner 数据并验证当前用户/工作区/目标，可供页面与 peer 共用实现。浏览器不得通过 add 任意自报技能来源。公开 browser-safe 类型建议放新增 `./definition-reference` 导出子路径，具体名称与 S4 冻结。

### 4.4 真实入口、状态机与 Wire

S4 的 127 选择来源和目标 → targets/read 获取 revision → 预览来源/版本/作用域 → 确认 → S4 节点校验 → peer add → 原子落盘回执 → 128。没有落盘回执不能显示完成。定义配置面显示真实引用并可移除，不编辑 S4 内容。

状态为未绑定 → 校验中 → 保存中 → 已绑定；校验/写入失败回到预览并保留选择。提交前取消零写入；提交后关闭不是撤销，响应丢失先 read 核对或幂等重试，撤销调用 remove。原子替换前崩溃保留旧文档，之后返回完整新文档；工作区切换丢弃旧界面回执。

定义插件缺席时 S4 禁止确认引用，阅读/克隆仍可用。来源缺席、移除或版本改变时保留身份，S4 显示不可用/版本变化；不静默追最新或回退另一层同名技能。引用取消不会改变正在运行的快照。

本片 Wire 是公开 registry、owner 持久化、定义面读取/移除，以及 S4 的真实 peer 消费。运行时应用必须由 S4 解析固定来源，并与 S6 的真实定义身份对齐；当前 personaOfProfile 只有指令/工具，不能据保存引用就称“已学习/已生效”。若要把内容送模型，须经已有会话事实封存链，不能仅临时拼请求。S4 不得修改 S6 文件；需要的运行接缝补丁由 S6 实施，范围先裁决。

### 4.5 行为验收清单

1. targets 只列真实可编辑目标；跨用户/工作区、只读、外部 runtime、同名遮蔽目标拒绝写入。
2. 同名不同 source/provider/scope 不合并；非法路径段及任意路径 payload 拒收。
3. 重复确认与响应丢失重试只存一条；真实 digest/版本或 null 可读回；返回成功但不落盘的变异必须被杀死。
4. 两个相同 expectedRevision 的不同写请求仅一个成功，另一冲突，原引用不丢；普通档案保存不抹掉引用。
5. 移除不改技能内容、安装状态和其他定义引用；克隆身份独立；删除重建不继承旧引用。
6. 取消、目标删除、写失败、写后响应丢失及重启覆盖；只能读到旧或完整新文档，无半截 JSON。
7. 缺定义插件可降级；缺源/版本变化保留引用且不按名字偷偷解析；保存/移除不触发模型。
8. 经真实 peer registry、声明依赖、peer-only 检查到存储再 read，不只测导出函数。S4/S6 汇聚后另验固定来源实际应用及会话事实重建，单片不越界声称通过。

## 5. 既有能力保行为与实现计划

### 5.1 不新增能力项的保行为规格

- 自动化仍由 automation owner 管理用户级任务 JSON、EventStore 运行记录及既有调度后台服务；工作区、会话、输入归属沿现有 dispatch/manual-run。calendar/interval/once、IANA 时区/夏令时、窗口幂等、宽限窗、错过不补跑不重写。保存只记录配置；停用只影响后续触发，不假称取消在运行任务。运行停止沿任务已有取消入口。
- 自动化创建/编辑取消零提前写入，失败保留草稿；服务状态与运行终态分开。claimed 不是完成，历史记录不随改名改计划而重写；能力缺席按既有必需目标与可选贡献语义处理。
- 定义仍由 team owner 保存工作区 AgentProfile，parseAgentProfile、目录存在校验、runtime/工具/可写权限约束保持。内置 runtime 不接收无人消费的 model/effort 覆盖。现有专家资产与档案多步写入不等于整体事务，UI 不声称崩溃必然全回滚。
- 日历 owner 为 calendar；用户级 `userDataDocKey(userId,'calendar','items.json')`，JSON `{version:1,items:CalendarItem[]}`。已有字段 id/revision/title/date/notes/status/priority/workspaceId/dueAt/remindAt/completedAt/createdAt/updatedAt/acknowledgedAt/notifiedAt 与可选 source 沿既有类型。workspaceId 是关联，不迁移用户归属。
- 日历 month/list/day 共用真实 items 投影；open→done→open 沿既有存储语义，旧 revision 提醒回执不能误确认改期事项。保存/删除冲突不覆盖新记录，取消零写入，失败保留草稿，崩溃后重读持久状态。同步来源事项只读，不把新建事项变成自动化任务。无外部服务显示未连接，已有来源记录继续可读。
- 保行为验收：自动化保存→手动运行→历史定位与停用；定义新建→真实召唤身份进入任务；日历新建→完成/改期/提醒/冲突刷新及来源只读。纯布局/样式/措辞用人工证据，涉及归属、授权、持久化与公开契约才用行为测试。

### 5.2 有序实现任务

以下均为阶段二计划，新增文件尚不存在。包简称同 §2。先合入 S1a，冻结 §6 接口，再查具体路径约束。新文件有效代码 ≤500 行；已有大组件只抽离本次职责，不夹带全包重构。

| 顺序/阶段             | 任务与可验收出口                                                  | 要新增/修改的文件                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| --------------------- | ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 Red                 | C10 隔离、原子读写、幂等、revision 冲突、缺席与取消先失败         | 新增 team `test/node/definition-reference-store.test.ts`、`definition-reference-control.test.ts`；扩展既有 `test/node/agent-control.test.ts`。                                                                                                                                                                                                                                                                                                                                                 |
| 2 Green               | 最小引用文档及 targets/read/add/remove，统一 owner 变更边界       | 新增 team `src/definition-reference.ts`、`src/node/definition-reference-store.ts`、`definition-reference-control.ts`、`definition-mutations.ts`；修改 `src/node/agent-control.ts`。                                                                                                                                                                                                                                                                                                            |
| 3 Refactor→Wire       | 公开声明、注册、定义读取/移除及 S4 消费，真实持久回执             | 修改 team `package.json`、`src/plugin.ts`、`src/surface/service.ts`、`AgentEditor.tsx`；新增 `src/surface/DefinitionReferences.tsx`；扩展 `test/plugin-entry.test.ts`。运行消费若裁决需要，由 S6 修改 `src/node/summon-catalog.ts`/`src/node/runtime-facts.ts` 并扩展对应测试，S4 不跨写。                                                                                                                                                                                                     |
| 4 Red                 | C19 分类、摘要载荷、去重与崩溃用例；正文路径不能通过摘要测试      | 新增 assistant-channels `test/summary-policy.test.ts`、`summary-delivery.test.ts`、`summary-control.test.ts`；扩展 `test/channel-runtime.test.ts`、`engine.test.ts`。                                                                                                                                                                                                                                                                                                                          |
| 5 Green               | 策略、来源登记、受限摘要、来源元数据与持久队列                    | 新增 assistant-channels `src/summary-policy.ts`、`summary-control.ts`、`summary-delivery.ts`；修改 `src/types.ts`、`channel-runtime.ts`、`engine.ts`、`engine-records.ts`，复用 store/outbox，不另建发送器。                                                                                                                                                                                                                                                                                   |
| 6 Refactor→Wire       | manifest/registry 与自动化真实输入创建接通，旧正文登记不变        | 修改 assistant-channels `package.json`、`src/plugin.ts`；修改 automation `src/node/delivery.ts`、`dispatch.ts`、`manual-run.ts` 中实际调用点和 `src/surface/model/connector-port.ts`，扩展 `test/node/dispatch.test.ts`、`manual-run.test.ts` 与 `test/delivery-target.test.ts`。仅显式摘要选择触发新登记。                                                                                                                                                                                    |
| 7 界面 Green→Refactor | 实现六场景，失败草稿/焦点/窄窗和真实空态可用                      | 修改 automation `src/surface/ui/{AutomationPane,AutomationEditor,AutomationCompose,AutomationSettings}.tsx` 与所属样式，新增 `AutomationDetail.tsx`；team `src/surface/{CollaborationPane,CatalogViews,AgentEditor,AgentDialogs}.tsx` 与所属样式；calendar `src/surface/ui/{CalendarPage,CalendarMonth,CalendarItems,CalendarEditor}.tsx`、`calendar.module.css`；assistant-channels `src/surface/ui/{ConnectorCenter,ChannelPreferences}.tsx` 与所属样式，新增 `ChannelSummarySettings.tsx`。 |
| 8 Wire→验收           | 给 S1 贡献清单、S2 任务定位、S8 导航目标，相关测试/变异及设备核对 | 仅改四插件必要的 `src/plugin.ts`、`src/browser.ts`、所属 surface 入口；复用 calendar `test/node/{control,store}.test.ts` 与各插件受影响入口用例；阶段二另写 `slices/s6.md` 实施回执与事前错误态图证。                                                                                                                                                                                                                                                                                          |

### 5.3 不碰的文件与验证范围

- 不改平台 app/ui/host/cli/desktop/core 与 plugin-contract/node-api/ui-api 源码、通用注册、导航、token、背景；公共接口需求交对应 owner。平台不出现本片插件知识。
- 不改 S4 的 `packages/topos-plugin-skill/**`、S3 模型、S7 偏好/系统通知、S8 归档存储、S9 自动化诊断子树；共用 manifest 的诊断段保持原样，必要接线交 owner 汇聚。
- 不改锁文件，不新增第三方依赖，不改守卫或豁免。若静态跨包依赖必须变化，先交指挥处理，不隐瞒锁文件影响。
- 阶段二只选四个受影响包的相关 Vitest 文件与该包 typecheck/lint；命令形态为 `pnpm --filter <实际包名> exec vitest run <相关文件>`、`pnpm --filter <实际包名> typecheck`、`pnpm --filter <实际包名> lint`。核心引用/通知各做一处有区分力的手工变异并逐字节还原，记录红例数；装配/终态跨层 BDD 按已有映射交指挥选择。此处列命令是计划，本阶段未运行。
- 真机待验：亮暗/图片主题单层背景、窄窗滚动与按钮可达、键盘/Esc/焦点归还、减少透明/动态、插件停用页回退、关闭重启后的真实持久状态。第三方实际投递未测，不以受控适配器证据外推供应商可用。

## 6. 待指挥裁决

1. **C19 终态与普通任务覆盖，阻断完整 Wire。** 现有 outcome 丢失终态，subscribe 无持久游标保证。推荐公共 owner 在通用 outcome 增加结构化终态与可信时间，并提供当前用户/显式工作区的可恢复终态游标或登记端口；枚举按真实运行状态冻结，旧调用兼容。备选首期只做显式登记的定时任务，141 明示覆盖范围；不得按正文猜失败或只用内存订阅假装恢复。
2. **C10 目标范围、定义世代与应用口径。** 推荐首期可编辑、自建、内置 runtime，保存引用与运行应用分开验收；只读资产先建独立副本。正常应用内删除重建清除旧引用。若要求识别应用外同 id 替换，需新增稳定定义世代并明确迁移，不以内容 hash 当身份。运行消费由 S4 解析来源、S6 提供所需定义接缝并各改自有文件，未接通仅称“引用已保存”。
3. **C10 来源协议与发布面，阻断 S4 的 127–128。** 推荐 S4 冻结 sourceId、digest、版本/null、作用域与克隆身份；S6 提供四个 peer 操作、add peer-only，S4 声明可选依赖。推荐公开 browser-safe `./definition-reference` 类型子路径；若静态 import 导致新增 workspace 包依赖，锁文件由指挥统一处理。版本变化先移除后确认重绑，不自动追最新。
4. **摘要默认、范围与旧正文兼容。** 推荐默认关闭、显式单工作区/目标、仅状态和可信时间，保留旧 result 投递，不静默迁移。若要求默认启用、扩大到全部任务或包含标题/正文/附件，须另定授权与迁移，不能用一个开关扩大已有授权。

## 7. 本阶段核对记录

上轮直接查看十二张亮暗图并读取原型、Cindy 与 Topos 源码；本轮补核对 input-outcome、peer-access、delivery-control、engine-records、summon-catalog 的真实消费与注册约束。Sumi task/context 本轮已执行，context 返回目标路径摘要；共享状态读取回执未记录，工具提示由沙箱外会话补记，不修改沙箱或共享状态。未执行 boundary confirm、run check、测试、构建、提交或推送。

## R10c（2026-11-27）

自动化列表按真实工作区分组，详情呈现调度、模型、运行方式与最近记录；新建弹窗选择空白、模板或对话创建；本机配置通过插件设置页访问。取消不创建，失败保留既有任务与输入。

设计依据与亮暗参照：[R10 设计记录](../../design.md#r10--r10c-自动化与模型供应商2026-11-27)。这是用户提供的既有设计参照复用，实际原生截图由指挥验收。
