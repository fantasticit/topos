# 任务：定时任务按任务放开只读网络取用

> 状态：**已经用户确认（2026-10-16）**。design §6.3 五条裁决均已确认、未改动初稿，第 1 节起开工。

## 0. 设计与 UX 初稿（本 PR，分支 `docs/automation-network-read-draft`）

- [x] 0.1 核对现状：`UnattendedPreapproval` / `parseUnattendedPreapproval` / `isPreapprovalAllowed` /
      `applyPreapproval` / `NEVER_PREAPPROVABLE_VIOLATION_KINDS`、`declaredNetworkRead`、`effectiveViolationOf`、
      `isTaskPreapproved`（宿主）、`preapprovalOf`（插件）、闸门经 `composition/agent.ts` 携带预批准（design §0）
- [x] 0.2 design：core 表达（§1）、插件存储与界面（§2）、风险与残余风险（§3）、兼容与协议（§4）、两个组合根（§5）
- [x] 0.3 UX 初稿 v1：`assets/network-read-v1.html` + `assets/render-network-read.mjs`，五屏九张 PNG（亮暗各一套，
      窄窗口亮色一张），配色只取真实 `tokens.css`；内嵌于 design §6 与 spec
- [x] 0.4 spec：`specs/automation-network-read/spec.md`，标明状态（已于 2026-10-16 经用户确认）
- [x] 0.5a 独立评审：1 高（模型可改写已开启任务的指令，开关保留即外带被持久化）→ 设计加「改指令即复位」；
      3 中（推翻「闸门只携带不使用」未承认 → 写明取舍并列为未决第 5 条；文案指向安全中心里做不到的按站点规则
      → 改为指向审批模式设置并重渲染初稿；保留开关的实现路径与 `BODY_FIELDS` 自相矛盾 → 改为单独赋值）；
      低项（子代理继承、spec 场景补全、变异漏项、MCP 已核、函数职责）均已处理
- [x] 0.5 在 `topos-prompt-hygiene-and-web-access/tasks.md`「后续」那一条加指向本 change
- [x] 0.6 **用户确认**（2026-10-16）design §6.3 五个未决问题：严格模式仍拒、文案照初稿、卡片并入既有一格、
      模型工具不能开启且改指令即复位、预批准经闸门交给策略（宿主零改动）；裁决写进 design §6.3

## 1. core（领域无关）

- [x] 1.1 Red：解析三条（缺 `networkAccess` → `'none'`、`'none'` / `'read'` 原样、`true` / `'READ'` / `null` /
      `'write'` / `1` 整份拒且码为 `MALFORMED_PREAPPROVAL`）放在新文件
      `packages/topos-core/test/security/preapproval-network-access.test.ts`（`preapproval.test.ts` 已 555 行，
      不再往里加）；`preapproval.test.ts` 三处、`test/loop/preapproval-enforcement.test.ts` 一处 `as` 伪造补 `networkAccess: 'none'`
- [x] 1.2 Green：`security/types.ts` 加 `networkAccess: 'none' | 'read'`（注释写明展开旁路对这一格同样成立、
      不设第二道防线及理由）；`security/approval.ts` 新增 `parseNetworkAccess`，fail-closed
- [x] 1.3 Red：`test/security/network-read-policy.test.ts` 新增「无人值守时按预批准放行」八条（spec 七个场景 +
      「非 network 目标不跟着放宽」）与 `prepareApprovalPolicy` 交参一条；来源 / 成因断在结构化字段上
- [x] 1.4 Green：`ApprovalPolicyInput.unattendedNetworkRead`（可缺省，缺省即否）、`declaredNetworkRead` 放宽、
      无人值守且靠这一格放行时来源记 `task-preapproval`（有人值守仍是 `mode-policy`）；为守住复杂度上限，
      模式判定那一段拆成 `modeDecision`（行为不变）。`prepareApprovalPolicy` 加第六参
      `unattendedNetworkRead = false`，`approval-authorization.ts` 的 `unattendedNetworkReadOf` 从闸门自己的
      `options.preapproval` 取值交进去（首次准备与等待后重读两处）。五处注释已改写，core 注释里引用本 change 时
      只写「openspec『按任务放开只读网络取用』」，不写带插件 id 的目录名
- [x] 1.5 Wire：`packages/topos-core/test/composition/preapproval-network-read-wire.test.ts`——经
      `makeAgentFixture` → `createAgent` 装出真闸门、不给应答通道（无人值守），中性探针 `probe_fetch`：
      预批准 `read` 执行且结局 `allowed-once` / `preapproved` / `task-preapproval`；`none`、无预批准、严格模式、
      未声明只读四种都不执行
- [x] 1.6 领域无关：core 改动与用例里没有插件 id、`web`、定时任务等领域词；`pnpm --filter @topos/core test`
      全绿（含既有领域无关守卫），守卫未改
- [x] 1.7 变异检验（每条改坏后逐字节还原；用例集为上面四个文件 + `preapproval.test.ts` +
      `preapproval-enforcement.test.ts`，共 70 条）：
  - 去掉 `|| input.unattendedNetworkRead === true` → 红 3（策略放行、交参、Wire 放行）
  - 把放宽写到严格分支之前（标准 / 严格判定之前直接放行） → 红 2（策略「严格模式不受影响」、Wire「严格模式」）
  - 解析把非法值当 `'none'` → 红 5（五个非法取值）
  - 放行来源写回 `mode-policy` → 红 3（策略放行、交参、Wire 放行）
  - `unattendedNetworkReadOf` 恒返回 `false` → 红 1，**只有** 1.5 的 Wire 用例（与预期一致：策略单测直接给参数，照不到接线）
  - 有人值守 + 预批准 `read` 时来源误记 `task-preapproval` → 红 1（「有人值守与今天相同」）

## 2. `@topos/plugin-automation`

- [x] 2.1 `types.ts` 加必填 `networkRead: boolean`；`task-doc.ts` 的 `readNetworkRead`（缺省 `false`、非布尔
      判 `AUTOMATION_TASK_INVALID` / `CORRUPT`）、`documentOf` 仅为真时写出。用例：`test/task-doc.test.ts`
      「允许读取网页（networkRead）」一组（旧文档、四种坏值、往返且关时不写出）。既有 15 份测试夹具补 `networkRead: false`
- [x] 2.2 `dispatch.ts` 的 `preapprovalOf` 交 `networkAccess: task.networkRead ? 'read' : 'none'`；
      `test/node/dispatch.test.ts` 断两种取值，既有那条的期望补 `networkAccess: 'none'`
- [x] 2.3 工具（`node/tools/input.ts`）：入参带 `networkRead` 键（任何取值，含 `null`）即
      `AUTOMATION_TASK_INVALID` → 工具 `invalid-input`，盘上不变；schema 与 `BODY_FIELDS` 不收它；
      `taskFromToolInput` 解析完再单独赋值：用户已开启且 `prompt` / `workspaceId` / `summon` / `modelProfileId` /
      `approvedMode` 解析后的值都没变才保留（原样回传同一份指令不算改动），否则为关。`updateTool` 在开→关时回执多一行说明
      （`receipt.ts` 的 `NETWORK_READ_RESET_TEXT`），`taskLinesOf` 在「执行权限」后注明「允许读取网页」；两件工具描述各加一句。
      用例：`test/node/tools-network-read.test.ts`（19 条，真读写）、`test/node/tools-receipt.test.ts` 一条
- [x] 2.4 `cli-format.ts` 的 `taskLinesOf`（`automation list` / `show` 共用）在执行权限后注明；`test/node/cli-format.test.ts` 一条
- [x] 2.5 界面：`automation-draft.ts` 草稿 `networkRead`（缺省关）与两头转换；`automation-commands.ts` 两处解析只认
      `true`；`AutomationSettings.tsx` 在「执行权限」块两档单选之后加 `SwitchRow`（`hint` 收多段，逐段成行，
      新增 `.switchHints`）；`automation-view.ts` 新增 `executionScopeLabelOf(mode, networkRead)` 供卡片与详情共用，
      `approvedModeLabelOf` 不动（按 design §2.3，而非本条原文的「`approvedModeLabelOf` 收两格」）；
      `AutomationTaskView.networkRead` 可缺省（老宿主不回即关）
- [x] 2.6 界面行为用例：`test/surface/ui/automation-network-read.test.tsx`（10 条：缺省为关、开关在执行权限一节、
      `role=switch` 且有可读名、拨开保存载荷带 `true`、不碰为 `false`、回执刷新后以落盘为准、开关不换说明、
      关时卡片与老宿主逐节点相同、开时不增行只并入一格、详情与卡片同一判据）；
      `test/surface/data/automation-network-read.test.ts`（4 条：两处解析、草稿往返、标签函数）
- [x] 2.7 变异检验（插件包，每条改坏后逐字节还原）：
  - `preapprovalOf` 恒给 `'none'` → 插件 `test/node` 红 1（dispatch）；验收用例红 2（见 3.1）
  - `automation_update` 不保留（`networkReadKept` 恒假） → 红 12
  - `documentOf` 漏写 → 红 13（往返 1 + 依赖落盘值的保留 / 复位 12）
  - 去掉工具层对 `networkRead` 键的拒绝 → 红 5
  - 改 `prompt` 时不复位（从复位表删掉 `prompt`） → 红 1
  - 编辑页开关不写回草稿 → 红 1；`automationTaskOf` 恒交 `false` → 红 2；详情改读 `false` → 红 1

## 3. 验收

- [x] 3.1 `packages/topos-plugin-acceptance/test/host/automation-network-read-wire.test.ts`：真调度循环 →
      `createAutomationDispatch` → `host.submit` → 真 `defaultDriver` → 宿主审批策略，夹具插件贡献中性探针
      `probe_fetch`（自报只读、目标 `network`、不出网）。开启 + 标准：执行 1 次、审计里来源 `task-preapproval` 的
      `approval.resolved` 1 条、零请求帧；未开启 / 严格模式 / 同形未声明只读：执行 0 次；子代理（种一个工具面含探针的专家包）
      开启执行 1 次、未开启 0 次。**宿主源码零改动**。变异：`preapprovalOf` 恒 `'none'` 红 2；core
      `unattendedNetworkReadOf` 恒假红 2；放宽写到严格分支之前红 1（严格模式那条）。另有 8 份既有验收夹具补
      `networkRead: false`，`app/automation-edit-wire.test.tsx` 三处期望改为「载荷显式带 `networkRead: false`」
      （旧文档缺这一格；真宿主的 `documentOf` 在关时不写出，盘上仍原样）
- [x] 3.2 命令行侧：`git diff origin/main -- packages/topos-cli packages/topos-host packages/topos-app` 为空；
      `@topos/cli` 既有用例全绿
- [x] 3.3 核对外部 MCP 工具不会透传 `networkAccess`：已由独立评审核过（`plugin-mcp/src/runtime.ts`、`gateway.ts`
      都不设，目标是 `external-tool`），结论写进 design §3.3
- [x] 3.4 实现验收截图（design §6.4）：S-ANR-1～5 九张，亮 / 暗与 430px 窄窗口；键盘与读屏由 2.6 的
      `role=switch` + `aria-label` 用例守（antd `Switch`，Tab 可达、空格切换）。偏差见 design §6.4
- [x] 3.5 `topos-prompt-hygiene-and-web-access/tasks.md` 那条后续已勾掉并指回本 change
- [x] 3.6 实现后独立评审：无高项。2 中——经可写工作区文件间接持久化外带（复位规则挡不住）→ 补进 design §3.3
      残余风险并给出使用约定；命令行措辞与界面不一致 → `automation show` 改为「可读取网页」。低项：core 报错去掉领域词
      「网页」（改「只读网络取用设置」）；`enabled` / `trigger` 保留开关的放大面写进 design §2.2；design §1.3 的字段
      同步为可缺省。未处理：回执用「多一行」证明复位说明（规则禁断文案，接受）

## 已知口子（本 change 不处理）

- `taskPreapproved`（越界类别那一条）排在模式判断之前，严格模式下也会放行；今天恒为空表，无实际后果（design §1.4）
- 没开这一项的任务调用网页工具被拒时，用户看到的是 core 的通用 `no-channel` 文字（指向「安全中心 → 审批规则」），
  不会指向这个开关；插件今天拿不到具体的拒绝成因去补一句
- 按域名的允许清单未做（design §2.4）
- 安全中心没有主动按站点建拒绝 / 允许规则的入口，按站点的规则只能从审批卡产生（design §1.4）
- `automation_*` 工具没有安全声明，标准模式下不询问；是否补声明是一次独立裁决（design §2.2）

## T3 可行性核查（2026-10-16）

- [x] 沿拒绝路径核查：`@topos/core` 的审批策略对无人值守、未获只读网络预批准的调用给出
      `unavailable` / `no-channel`；会话 `approval.resolved` 只存 `decision` 与通用 `source`，
      审计 `approval.resolved` 存通用 `decision`、`decisionSource`、`actionSummary`、工具、
      目标与规则字段。两处都没有「任务未开启允许读取网页」这一成因字段。
- [x] 核查插件可用端口：`PluginAgentEnvelope` 仅含 `type`、`sessionId`、`phase`、`reason`；
      `PluginAgentAccess` 能提交、订阅状态、处理待答请求，但不提供该次审批的结构化成因。
      独立评审发现现有 `PluginSessionPresenter` 可经插件生命周期另加会话展示帧，然而它的
      `modelProjection` 固定为 `none`，不能替换 core 已写入模型与审计的通用提示；没有精确成因
      也就不能可靠选择何时补帧。根据任务开关与 `no-channel` 猜测，会把严格模式、未声明只读等
      其他无应答场景误报成本开关未开启。
- [x] 裁决：按交接单要求在此停止实现，不改 `@topos/core` / `@topos/host`，也不为本插件
      往平台插件 API 加专用口子。尚未找到第二个独立真实消费者，因此也不提出平台新原语。
      本项只归档可行性结论；没有产线改动，变异检验不适用。
