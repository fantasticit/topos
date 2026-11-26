# S9：用量、帮助、关于、诊断与外部未连接态

日期：2026-11-26。状态：第一阶段规格草案，待指挥裁决后实施。代码核对基线：`bb5bad28defb7f818a35437add5b4248f01231ed`。本文的新类型、方法和文件均为拟议实现，不表示能力已经存在。本阶段只写本文件，不改产品代码、依赖或其他切片文档，不运行测试、构建、boundary confirm 或 run check。

## 1. 范围、证据与场景

### 1.1 权威与代码现状

- 服从本 change 的 `design.md`「口径裁决」：C18只统计token，无金额、预算、价格、币种或预算通知；`gap-analysis.md` §3/§4残留的预算描述不进入实现。外部服务只提供未连接态和本机草稿，不产生远程授权、共享链接、诊断编号或计费回执。
- 设计根目录D：`/Users/custw/.codex/visualizations/2026/11/26/01a217be-d968-7693-9c3e-0554bec6c431/meyli-topos-ux-v6/`。编号来自 `D/assets/v6/routes.csv`；字段和交互来自同目录的 `ux6-system-pages.js::ux6About/ux6Additional`、`ux6-dialogs.js::ux6Dialog`、`settings-dialogs.js::enhancedDialog`。已用看图能力逐项对照下表18个编号的 `frames/{light,dark}-NNN.png`，另看亮暗 `about-full` 和窄窗19/20/21（关于、诊断预览、用量历史；映射见 `capture-report.json`）。这是原稿核对，不是产品运行验收。
- 已读 `CLAUDE.md` 及架构、插件边界、测试、UX原则、产品措辞、主题规则；基础层仅依赖S1a的相应原语，合入后按 `slices/s1-interfaces.md` 适配，不自建替代壳或背景真相。
- `packages/topos-host/src/observability-rpc.ts::statsOverview` 经 `session-logs.ts::listAllSessions` 枚举当前用户工作区，包含归档和派生会话，并返回 `unreadable`。`packages/topos-core/src/observability/{types,stats,tokens}.ts` 已有四项token、按模型和日聚合；`runs === 0` 表示没有记账，不等于零消耗。尚缺完整的历史筛选/分页/CSV端口。
- `packages/topos-core/src/session/types.ts::RunModelEvent` 没有来源身份快照；生产者是 `composition/agent.ts::recordRunModel`，只记录实际模型名、可选档案ID等。`loop/run.ts::recordSettled` 在运行收尾写累计usage、steps、状态和时刻；它们不能再当每轮增量累加。`model/usage.ts` 的 `filled` 是传输归一信息，不能假定结算事件已持久化它。
- `packages/topos-core/src/session/log.ts::forkSession` 把种子重新落盘，首条 `session.forked` 有 `parentSessionId/parentSeq/seedCount`，种子从序号2开始；`fork-rebase.ts` 保留普通记账事件内容。复制历史不能当成新消耗；现有分叉标记是可复用证据，不能另造第二份分叉事实。
- `packages/topos-app/src/features/diagnostics/ui/DiagnosticsCenter.tsx` 已接自检、运行明细和回放；`data/observability-commands.ts` 已调用 `doctor.check/stats.overview/run.inspect/session.replay`。`doctor-check.ts` 会探测端点，不能在打开帮助/准备离线诊断时隐式调用。
- 反向诊断贡献已存在：`packages/topos-plugin-node-api/src/index.ts::PluginDiagnosticContribution.probe` 返回title/status/detail/可选metadata；`packages/topos-plugin-runtime/src/agent-contributions.ts::materializePluginDiagnostics` 从registry物化并隔离单项失败。这不是具有选择、取消、内容白名单和安全导出承诺的收集接口，不能未经审查直接导出detail。
- `packages/topos-plugin-node-api/src/diagnostics-access.ts::PluginDiagnosticsAccess` 是宿主给插件的访问面，可读原始会话；它与上条反向贡献方向不同。`packages/topos-plugin-automation/src/node/diagnostics/{bundle,export}.ts` 已有专属JSON导出，会收集原始会话和环境路径，不能直接作为默认全应用报告；`node/user-data.ts` 已通过dataDir/userDataDocKey取得私有落点。
- `packages/topos-host/src/health/log.ts` 后台日志每段5 MiB、保留当前段和`.1`，允许单行越界；`main.ts::daemonLogPath` 提供实际落点。壳 `startup_diagnostics.rs::host_console_stdio` 在系统应用日志目录写 `host-console.log`，启动时保留上一份。不能宣称已有统一按天保留策略。
- 应用版本来自 `packages/topos-app/src/app/shell/SidebarVersion.tsx` 使用的Tauri API，宿主版本来自 `packages/topos-host/src/version.ts`，插件版本来自真实manifest目录。`packages/topos-desktop/src-tauri/src/lib.rs::check_update` 恒为false；`src-tauri/tauri.conf.json` 的updater公钥为空、endpoints为空。`quit.rs::QuitGate` 只解决退出门闩，不是完整的更新忙碌判据。

### 1.2 场景清单

组件名为计划名；平台页面归 `packages/topos-app/src/features/diagnostics/`，经S1a设置壳注册原语挂载。原型URL只定位图稿，不成为可信业务状态。

| id  | 场景 → 页面/组件                             | 相对v6图稿的偏离及理由                                                                              |
| --- | -------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| 29  | 帮助 → `HelpCenter`                          | 保留指南、快捷键、问题诊断三行，只指向已注册入口，不虚构支持渠道。                                  |
| 30  | 关于 → `AboutCenter`                         | 品牌取实际发行资产；删除设计候选和样本版本；更新、统计上报缺服务时明确不可用。                      |
| 99  | 存储入口导出诊断 → `DiagnosticsExportDialog` | S8仅挂入口，选择后进入同一真实脱敏预览，不直接导出原始会话。                                        |
| 110 | 使用指南 → `UsageGuideDialog`                | 保留四步顺序，说明真实模型、工作区、确认及结果入口，不指向不存在的操作。                            |
| 111 | 版本与许可 → `AboutDetailsDialog`            | 显示真实应用/宿主版本和发行许可，不搬候选说明或宣传口号。                                           |
| 139 | 用量 → `UsageCenter`                         | 改名「用量」；删除金额、余额、月预算、阈值，替换为四项token、总量及缓存命中率。依据design口径裁决。 |
| 140 | 用量历史 → `UsageHistoryCenter`              | 金额列改token；日期/来源/模型/任务取本机记录；导出真实筛选结果CSV。                                 |
| 144 | 远程连接 → `RemoteConnectionCenter`          | 删除样本设备，显示服务未连接和空设备集合；不开端口、不提供可启用的访问开关。                        |
| 145 | 共享任务 → `SharedTasksCenter`               | 删除样本共享任务，显示未连接及本机草稿，不假称已共享或已产生有效期。                                |
| 161 | 运行组件版本 → `ComponentVersionsDialog`     | 只读已装配目录和实际探测结果；无制品时删除版本单选、切换/回退。                                     |
| 162 | 更新准备 → `LocalUpdateDialog`               | 无候选就未选择，检查过与可安装分开；无可信验证/安装器时不出现模拟安装或成功态。                     |
| 163 | 诊断预览 → `DiagnosticsPreviewDialog`        | 真实脱敏JSON；主操作为本地导出，上传说明未连接；不读会话正文、不模拟发送。                          |
| 164 | 诊断编号 → `DiagnosticsUploadUnavailable`    | 原稿成功态不实现，改未连接、无编号和本地导出入口；查询参数不能制造成功。                            |
| 165 | 日志设置 → `LogPolicySection`                | 调试与崩溃准备只影响本机，不自动上传，展示真实期望值/生效值及失败原因。                             |
| 166 | 日志位置 → `LogLocationsDialog`              | 列真实后台/壳日志位置和可用性，可复制/打开；只读，不提供假迁移。                                    |
| 167 | 许可来源 → `LicenseSourcesDialog`            | 仅来自实际随包许可清单，缺项明确报告，不搬原型字体/品牌授权声明。                                   |
| 168 | 来源共享范围 → `RemoteScopeDraftDialog`      | 无设备身份时只编辑来源草稿，没有可信设备；保存不授权调用、不共享密钥。                              |
| 170 | 任务共享范围 → `TaskShareDraftDialog`        | 只保存真实任务的只读范围草稿，不建链接/倒计时；没有任务就不可保存。                                 |

### 1.3 呈现与交互

依赖S1a的token、设置壳注册、集合壳、控件/状态/浮层和背景合成原语，不另立颜色、导航、页边距或焦点机制。保持标题→说明→分组行及单一主操作层级，长页正文独立滚动，窄窗允许分组行上下排列。用量表窄窗保留日期/任务/总量，分项通过同一条目的详情访问；不以折叠隐藏执行进度。原稿对应19/20/21窄窗用于对照结构，不照抄其样本数据和金额。

所有加载、空、部分数据、失败、取消、缺能力状态都有单一结构化判据及实际可执行的下一步，不只靠颜色。Esc关闭最上层，焦点归还触发者，同一内容不同时开两份预览。依赖S1a运动、减少动态效果及减少透明原语；浮层实底、正文不重复绘制背景。token改版及原稿缺少的失败态须在第二阶段编码前补事前亮暗图/必要三帧和静态降级证据；本阶段不额外写图片。

## 2. C15：全应用诊断导出与日志策略

### 2.1 Cindy机制、owner和作用域

调研摘要§6描述上传，没有本地预览导出包；Topos增加本机闭环，不复制上传。参考Cindy `apps/desktop/src/main/log-upload/{sourceAllowlist,redact,limits}.ts`：先筛来源白名单，再做凭据/邮箱/路径脱敏，默认回溯两天，对读取字节、记录数、正文长度设限。正则脱敏不能替代内容来源控制。

平台宿主拥有收集、脱敏、快照和导出，薄壳提供系统日志位置/原生文件选择桥。插件只提供自己的诊断内容，平台不识别具体插件。默认范围为当前用户、本机版本/平台及安全错误元数据；任务范围必须带workspaceId/sessionId/runId，由宿主核对当前用户归属，不能依赖界面选中工作区。公共进程日志没有可靠用户归属时，只提取白名单启动/健康字段，不输出其他用户记录或任意stderr正文。

### 2.2 数据与公开端口（拟议）

```ts
type RunRef = { workspaceId: string; sessionId: string; runId: string };
type DiagnosticSelection = {
  includeRecentErrors: boolean;
  run?: RunRef;
  contributionKeys: readonly string[];
};
type SafeDiagnosticEntry = {
  at: number | null;
  level: 'info' | 'warning' | 'error';
  sourceKey: string;
  code: string;
  fields: Readonly<Record<string, string | number | boolean>>;
};
type DiagnosticIssue = {
  sourceKey: string;
  code: 'unavailable' | 'unreadable' | 'truncated' | 'excluded' | 'scope-rejected';
  omittedCount?: number;
};
type DiagnosticPayload = {
  schemaVersion: 1;
  createdAt: number;
  selection: DiagnosticSelection;
  environment: { appVersion: string | null; hostVersion: string | null; platform: string };
  entries: readonly SafeDiagnosticEntry[];
  issues: readonly DiagnosticIssue[];
};
type DiagnosticPreview = {
  snapshotId: string;
  expiresAt: number;
  payload: DiagnosticPayload;
  bytes: number;
  sha256: string;
};
type LogPolicy = { schemaVersion: 1; debugEnabled: boolean; prepareAfterCrash: boolean };
```

SafeDiagnosticEntry.fields虽然是传输字典，实现仍按来源/原因码采用闭集白名单，不允许任意键值透传。任务条目只含状态、时间、模型身份及数值统计；不含提示词、对话正文、工具参数/输出、文件/附件内容、请求头、凭据或完整配置。不可识别字段排除，原始异常不能直出预览。用户/路径等身份按报告内局部别名脱敏；UI中166展示的真实路径不进入报告正文。

拟议宿主方法：`diagnostics.prepare(selection)`、`diagnostics.export({snapshotId, sha256, destinationToken})`、`diagnostics.discard(snapshotId)`、`diagnostics.log-policy.read/update`、`diagnostics.log-locations`。导出回 `{path, bytes, sha256, exportedAt}`，不回服务编号。destinationToken由原生选择器绑定此次保存授权；浏览器不能用任意RPC字符串取得写文件权限。userId取连接上下文，不由请求提供；公共登记交S1。

保留现有 `PluginDiagnosticContribution.probe` 和doctor链。拟议扩展为独立可选安全收集方法 `collect(selection, signal)`，并声明支持范围、离线性及安全字段；老probe未声明安全收集时只参加显式自检，不自动进入报告。不再搭一套与现有diagnostic registry并行的固定插件目录。契约扩展、代际失效和运行中取消由公共owner串行实现；无贡献时平台报告仍可用。组件/许可贡献同样以中性声明接入，不从插件私有目录推断。

本片在专属插件诊断子树内增加安全投影适配，不能把 `bundleOf` 的原始records交给平台；不迁移其任务/运行存储。既有专属原始导出若保留，须明确内容范围，新全应用入口不调用它；两组空选择不得省略成“全选”。

### 2.3 持久化、状态机、失败与恢复

- 事实源为既有EventStore、运行状态及日志，只读收集不触发端点探测、迁移、清理或任务写入。
- LogPolicy经DocStore原子写入 `userDocKey(uid, 'desktop-diagnostics-policy.json')`；默认两项关闭，启动读取。这是拟新增的平台文件键，含点号的文件名不占用插件dataDir的合法单段目录名，避免平台自用目录与插件命名空间碰撞。用户期望值与实际生效值分开，写失败保持旧值。调试只增加白名单结构化信息，不能打开请求正文日志；共享进程中只影响本用户带归属的诊断，无归属的全局日志等级不由某用户开关改变。不能应用的来源明确标不可用。
- 预览快照在宿主内存按用户/连接持有，最长10分钟，断开/取消/过期丢弃；不持久化未经确认的包。将DiagnosticPayload序列化为带末尾换行的UTF-8 JSON，计算最终字节数和SHA-256；外层DiagnosticPreview与导出回执不写回payload，避免摘要自引用。导出只能写预览对应的不可变字节，源日志后来变化不影响它；改变范围需重新预览。
- 新产品限制参考Cindy：默认回溯最近两天可判定时间的记录；单来源读取≤8 MiB、总读取≤24 MiB、最多4000条、单条说明≤2000字符、最终JSON≤8 MiB。无时间项单列，不编日期；超限有truncated、遗漏计数或未知说明。长字段/单条超限须裁剪后重新计算最终体量，不能只限制读取体量。
- 目标目录同文件系统内独占创建临时文件，写完/关闭后以“不覆盖”语义发布；同名报冲突或选择新名字，不能用会覆盖目标的普通rename替代。失败只移除本operation临时文件，保留既有文件。提交前取消可中止收集/写入，发布后关闭不声称撤销文件；重复确认按operationId去重。
- 状态为 `selecting → collecting → preview-ready → choosing-target → exporting → exported`；任一步可failed，提交前可cancelled；过期要求重预览。单来源失败保留其余有效条目和issues，不能冒称完整。崩溃后不自动重复导出；重开重新预览，仅清理可证明属于本能力的过期临时文件，不扫描任意目录。
- 保留既有后台5 MiB×两段及单行越界事实；壳各自显示实际轮转策略，不增加无效保留期输入、不宣称统一按天删除。回溯窗口不是保留期。S8只能经公开清单协调，不回收用户主动导出的文件。
- prepareAfterCrash只保存本机最小异常标记 `{schemaVersion, observedAt, reasonCode}` 到 `userDocKey(uid, 'desktop-diagnostics-pending.json')`。需壳确认异常结束/启动失败；普通WebView断线、正常退出、后台驻留不能直接当崩溃。下次打开仅提示准备诊断，仍手动预览导出；标记不含正文、不构成上传队列。缺异常观测能力时开关不可用。宿主已经失联时由壳保存待提示状态，经公开桥在恢复后交接，不假设失联宿主还能完成RPC写入。
- 缺壳仍可预览；保存/打开位置桥不可用须保留可读安全内容并说明能力缺席。宿主断线、读失败和没有近期错误是不同状态。上传一律按C22未连接降级。

### 2.4 行为验收

1. 两用户/两工作区/相同runId只取得明确授权范围；跨用户引用、伪造贡献键和其他连接snapshotId拒绝。
2. 源混入凭据头、转义JSON密钥、邮箱、路径、正文和未知字段，预览及文件均排除；未知来源不能只经正则就放行。
3. 预览后追加/轮转日志，文件仍与预览字节/SHA一致；改范围、快照过期、贡献代际卸载要求重收集或明确缺项。
4. 空、不可读、超限、无插件分开；一来源失败不吞其他来源，也不报告完整。
5. 原生选择取消、收集/写入取消、磁盘满、冲突、拒写、中途崩溃不覆盖目标、不改源、不留伪成功；发布后的取消不误删成品。
6. 日志设置重开生效，失败保留旧值；异常标记可恢复，正常退出不误报；预览前不导出，不发生网络请求。
7. 从帮助/关于/存储入口进入同一流程；显式自检沿原doctor链，不因打开帮助或准备报告隐式探测端点。

## 3. C16：关于、组件版本、许可与本地更新准备

### 3.1 Cindy机制、owner和作用域

参考摘要§6及Cindy `main/agent-binaries/binary-version-probe.ts`：固定路径执行--version、严格首行解析、超时/缓冲限制、中止及临时运行目录；探测不应初始化用户运行目录。`main/updateAutoRelaunchPolicy.ts`、`updateRelaunchSafety.ts` 将候选ready与忙碌/系统空闲/恢复窗口分开，查询失败阻止无人值守安装。

平台宿主汇总实际组件和许可；薄壳拥有应用版本、平台、制品检查及原生生命周期。插件自报自己的组件/许可，平台不写专属探测器。安装信息属本机；准备意图属当前用户；忙碌覆盖整个将受影响进程，不只当前页面会话。

### 3.2 数据、持久化与接口

```ts
type ComponentVersion = {
  key: string;
  title: string;
  version: string | null;
  source: 'application' | 'host' | 'manifest' | 'probe';
  status: 'available' | 'missing' | 'unreadable' | 'timed-out';
  observedAt: number;
};
type LicenseEntry = {
  key: string;
  title: string;
  version?: string;
  licenseId?: string;
  sourceLabel: string;
  text: string;
};
type LocalUpdateCandidate = {
  schemaVersion: 1;
  candidateId: string;
  version: string | null;
  platform: string | null;
  arch: string | null;
  bytes: number;
  sha256: string;
  integrity: 'checked' | 'failed';
  authenticity: 'verified' | 'unavailable' | 'failed';
  compatibility: 'supported' | 'unsupported' | 'unknown';
  installer: 'available' | 'unavailable';
};
```

版本查询只读，不另落权威版本表；内存缓存带observedAt。应用取Tauri真实版本，宿主取实际发行版本，插件取已装配manifest；可选可执行组件只调用owner登记的固定路径/参数，不经shell、不联网、不安装，取消/超时释放进程和临时目录。解析不了用null和状态，不填默认版本。无替换制品不提供版本切换器。

许可来自实际随包UTF-8清单/文本，拟新增 `packages/topos-desktop/resources/licenses/index.json`，相对路径限制在该许可目录内，条目对应组件/资产版本及来源。该目录目前不存在，须由发行证据产生内容并在打包资源接线，不能只把文件留在仓里。缺文本/来源、清单损坏显示部分可读，不推断授权；原稿列的字体和品牌许可只有实际随包且证据齐备才展示。

本地候选由原生选文件后只读检查，格式/可信根见§8裁决。SHA-256只证明选中字节一致，不等于可信签名；未知格式不能猜版本/架构。无验证器/安装器时authenticity/installer为unavailable，可显示检查结果，不进入可安装态。任意JSON/可执行文件不得被当成更新脚本执行。

当前用户准备记录经DocStore原子写入 `userDocKey(uid, 'desktop-update-preparation.json')`：schemaVersion、候选引用/摘要、检测结果、schedule=none|when-idle、revision。源路径只留壳/宿主；壳自己的候选定位及最小恢复记录经系统app-data存版本化JSON，不拼Topos用户目录，两端以operationId关联，只有宿主记录用户意图。文件变动/移动要重检查，取消不删用户制品。

拟议 `about.read/components/licenses`、原生 `localUpdate.inspect(fileToken, signal)`、宿主 `updatePreparation.read/schedule/cancel`；公共RPC、Tauri allowlist与资源登记交S1。插件元数据复用实际目录及中性可选贡献，新增公开字段串行冻结；不让平台import插件实现。

### 3.3 入口、状态机、失败与恢复

关于显示真实版本，组件只读详情，许可离线阅读。无在线源时原「检查更新」显示未连接说明，并给「检查本地安装包」真实动作；现有false不得映射成最新。匿名统计上报固定关闭且不可启用，C18本机计数仍有效，二者不能共用开关。

状态为 `no-candidate → inspecting → inspected-blocked | ready → scheduled → eligible`，检查可失败/取消，安排可撤销。完整性、真实性、平台/架构、版本兼容和安装器都成立才ready；低版本不默认允许降级。eligible只表示可交接安装，不能显示安装成功。真实替换/回退方案尚未确认，本轮推荐只实现本地检查和可撤销准备记录，不执行安装；162要明确这项边界，不能做模拟成功。

空闲安排默认关闭；读取S1/S2/S6/S7中性忙碌快照：运行、排队、待确认、未保存草稿/编辑、进行中的导入/导出；unknown/查询失败均阻止交接。安排不停止任务、不用sleep推断空闲；交接前重校验摘要/忙碌并与提交新运行共享互斥门闩。缺公共机制只能保存未生效意图和阻断原因，不能启用自动安装。崩溃重开重验候选/记录，不自动执行；损坏记录不能触发重启。取消不影响S8清理安排。

### 3.4 行为验收

1. 版本来自真实注入事实；缺失、超时和不可识别输出不替换成样本；探测不改用户配置/任务目录。
2. 许可清单/文本逐项对应；路径穿越、缺文件不读目录外内容，不把部分清单报完整。
3. 无更新源不发网络请求、不报告最新；统计上报不可启用，本机token仍可查。
4. 平台/架构不符、哈希变化、无可信验证/安装器均阻止ready；检查过程不执行制品、不破坏当前应用。
5. 安排后新增运行/待确认/草稿、忙碌查询失败或候选被替换均阻止交接；取消/损坏记录/重启不产生安装副作用。
6. 关于→组件/许可/本地检查真实接线；仅准备时无安装成功回执。真正安装和回退需后续独立真机证据。

## 4. C18：本机token用量与历史

### 4.1 Cindy机制、owner、口径与作用域

参考摘要§1以及Cindy `main/localDb/{dailyModelUsage,dailySessionUsage}.ts`、`main/usage/usageHistory.ts` 的按天/模型/任务读取、宿主聚合、带新鲜度缓存。参考快照的usageHistory源码也含金额/多设备分支，不能据摘要宣称源码没有金额；这里只采用Topos design裁定的token子集，不移植金额、多设备或SQLite。

运行时拥有持久事件，宿主拥有查询/筛选/CSV，app只呈现。默认当前用户在本机全部工作区，可筛当前工作区/任务；完整归属随请求携带，不信任界面当前选择。归档不减量，派生运行计真实消耗；无法证明父任务归属时计总量、单列归属未知，不猜插件领域。

总token=input+output+cacheRead+cacheWrite；输入总量=input+cacheRead+cacheWrite；缓存命中率=cacheRead/输入总量，分母0为null。与现有tokenCalendar口径一致；缓存不能再算入input而重复相加。结算steps表示请求次数，不用运行数冒充。失败/取消有结算就计入；无结算是缺数据，真实零结算与缺数据必须区分。

历史结算没有字段完整性事实时，缓存率只表示「按已记录数值计算」，quality=unknown，说明部分来源可能缺报；不根据当前fillUsage、当前模型配置或通知文案推断历史。精确质量元数据需另裁决，不能回填编造。热力图/每日柱图/模型及来源分组/任务排行从同一结果派生；活跃连续天仍按既有轮次日历，不改为金额或token阈值。

### 4.2 数据形状与来源

```ts
type UsageQuery = {
  workspaceId?: string;
  sessionId?: string;
  sourceKey?: string;
  modelKey?: string;
  range: 'all' | '30d' | '7d' | 'today' | { day: string };
  timeZone: string;
  pageSize: number;
  cursor?: string;
};
type UsageRow = {
  workspaceId: string;
  sessionId: string;
  runId: string;
  settledSeq: number | null;
  settledAt: number | null;
  model: string | null;
  profileId: string | null;
  source: { key: string | null; title: string | null; provenance: 'recorded' | 'unknown' };
  status: string | null;
  requests: number | null;
  tokens: TokenTotals | null;
  quality: 'recorded' | 'partial' | 'unknown';
};
type UsageIssue = {
  code:
    | 'unreadable'
    | 'unsettled'
    | 'date-unknown'
    | 'source-unknown'
    | 'attribution-unknown'
    | 'duplicate-conflict'
    | 'quality-unknown';
  count: number;
  workspaceId?: string;
  sessionId?: string;
};
type UsagePage = {
  schemaVersion: 1;
  snapshotId: string;
  generatedAt: number;
  query: UsageQuery;
  rows: readonly UsageRow[];
  nextCursor: string | null;
  totals: TokenTotals;
  cacheHitRate: number | null;
  issues: readonly UsageIssue[];
  since: number | null;
};
```

TokenTotals复用公开四项和记账运行数；UsagePage的totals、issues是整个筛选快照的值，不是当前页值。缺结算行tokens/settledSeq为null。展示标题取当前会话呈现/元数据，重命名不重记用量；缺标题显示产品级空名，不把内部ID当标题。返回不含密钥、端点查询参数和提示词。

模型按实际run.model及已记来源身份分组，同名模型不同来源不混合。S3提供稳定来源key、脱敏显示名和筛选目录；不能以现在的profileId→channelId反推历史。推荐最小公共扩展：run.model记录可选来源快照 `{sourceKey, sourceTitle}`，由S3解析实际所选来源，交运行入口一次记入，旧日志永久unknown。涉及 `session/types.ts`、`composition/agent.ts::recordRunModel`、AgentConfig接线和协议次版本；需公共owner串行冻结，S9不擅改。未批准时来源维度只能部分完成，必须报告缺口。

### 4.3 持久化、真实入口、状态与恢复

事实保留既有版本化EventStore，不新增独立累计账本、不改管并发槽的budget.ts、不引入数据库。首版宿主内存快照按用户/完整筛选/时区/源日志修订隔离，重启从日志重建。S8真实清理后已删记录不能重建，总量会减少，界面明确「仅统计本机保留记录」；要永久累计需另裁决账本，不能暗建第二份真相。

入口为设置「用量」→携同一筛选的「用量历史」→真实任务定位；筛选不改变当前模型。拟议 `usage.query(query)`、`usage.export({snapshotId, destinationToken})`；聚合、每日/模型/来源明细、任务排行和导出使用同一快照。保留stats.overview原消费者，不无关重写stats-metrics.ts。

按(workspaceId,sessionId,runId)配模型与结算；同一物理结算只计一次。父项含子项的合计不能再与子行相加；父子关系沿既有通用归属证明，无证明单列。重新打开相同runId、多结算或段交错报告冲突，不默默用错误段混算。

分叉去重首先识别session.forked及其seedCount覆盖的复制种子：只计原始执行一次，子会话之后的新运行独立计；追溯父记录不可读时仍不能把已证实的复制种子当新执行。S2导入必须给公开的原始运行来源/副本边界，不能凭新sessionId重计，也不能按文本/模型相似性删除合法运行。多份副本的原始来源应唯一归并；无法判定则报告歧义及统计范围，不能声称精确。现有分叉可复用，跨文件导入来源契约需S2冻结。

日期用结算UTC epoch按请求的IANA时区归日；最近7/30自然日含今天，单日严格校验。按每个时刻处理夏令时，不把现有固定偏移当全年时区。旧事件无at进入日期未知：all可含，日期筛选不伪造归日并报告排除数量。活跃轮次日历与token结算日历是不同事实，不能互相替代。

分页默认50、上限200，结算时刻倒序，再按工作区/会话/结算序号全序打破并列；null日期置后。cursor绑定用户/筛选/时区/snapshotId，快照寿命与内存上限须在实现时同常量统一，推荐10分钟；追加运行不改变已翻页快照，过期要求刷新。CSV覆盖整个匹配快照，不只当前页；UTF-8，逗号/引号/换行正确转义，标题公式中和，含四项token/日期未知/质量字段；同名不覆盖/取消复用C15文件发布机制。

状态 `idle → loading → ready | empty | partial | failed`；刷新保留旧值并标更新中，按请求代次丢弃切筛选/用户后的迟到结果。取消只停查询/导出，不中止任务。宿主断线不给全零；坏日志保留可读部分和下界说明；重开重建，旧快照/cursor失效，不自动重导出。没有记账时total.runs=0，UI显示暂无记录而非零消耗承诺。

### 4.4 行为验收

1. 同runId跨用户/工作区不串账；失败/取消有结算计入，无结算与真实零结算可区分。
2. 父子、归档、分叉种子、重复分片读取和导入副本不双计；删除/重绑当前档案不改历史来源，同模型不同来源不合并。
3. 明确数值验证四项总量/缓存率/零分母/质量；跨午夜、夏令时、缺日期验证筛选、聚合、全量CSV一致。
4. 坏日志/缺日期/缺来源/无插件都有issues；不清零整页，不把下界当完整。
5. 翻页期间追加记录、切时区/用户、清理、快照过期无重复漏行或越权；顺序全序稳定。
6. CSV覆盖全筛选并防公式、正确转义；取消/拒写无成功回执；查询不改模型、事件或任务归属。
7. 用真实运行→持久结算→宿主query→页面/CSV证明Wire，手工变异去重/作用域关键实现，记录红例数后逐字节还原。

## 5. C22：远程、共享、诊断上传和外部未连接态

### 5.1 对标、owner与范围

Cindy摘要及main/log-upload上传机制可作状态拆分参考，不构成Topos身份、共享或计费服务已经存在的证据。本机daemon、模型连接、渠道不等于跨设备认证/共享后端；只规格化未连接态和本机草稿，不实现服务成功分支、远程撤权或上传重试队列。

平台宿主拥有本机状态/草稿，未来服务owner另定。S9拥有144/145/164/168/170和关于统计上报说明；135归S3、124归S4，消费同一中性未连接契约，不接管其页面/存储。托管额度不与C18混合，共享本机列表可见不等于授权。

### 5.2 数据、作用域与持久化

```ts
type ExternalAvailability = {
  status: 'not-connected';
  reason: 'service-not-configured' | 'capability-unavailable';
  canSaveLocalDraft: boolean;
};
type RemoteScopeDraft = {
  schemaVersion: 1;
  revision: number;
  selectedSourceKeys: readonly string[];
};
type TaskShareDraft = {
  schemaVersion: 1;
  revision: number;
  workspaceId: string;
  sessionId: string;
  access: 'read-only';
  validityDays: 1 | 7;
  includeResultRefs: readonly string[];
};
```

有效期1/7天只是本地用户意图，不产生expiresAt/倒计时。无服务不存设备ID/可信状态/配对凭据/remoteEnabled=true。结果引用只经S2/owner公开描述校验，不能自读插件文件；不预读正文或密钥。

当前用户DocStore原子写 `userDocKey(uid, 'desktop-remote-draft.json')`；共享草稿写 `userDocKey(uid, 'desktop-share-drafts.json')`，文档格式为 `{schemaVersion: 1, revision, drafts: TaskShareDraft[]}`，专责helper按工作区/会话二元组更新唯一条目，校验归属后在同一原子修改中处理revision。两者使用平台文件键，不占插件dataDir目录名。禁止请求指定userId或任意路径。未来服务若由插件提供，只存其公开dataDir/作用域，不反向读平台路径；迁移需公开契约。诊断快照归C15，本轮无上传队列、服务编号、已发送记录。匿名统计固定关闭，不保存暗含未来可自动上传的同意状态。

### 5.3 入口、状态机、失败与降级

144显示「远程服务未连接」和空设备，来源范围可编辑本机草稿；来源目录取S3真实身份，保留真实模型设置导航，保存不授权调用。145显示「共享服务未连接」及草稿集合，从当前用户真实任务准备只读范围；不把草稿放进已共享栏目。164无编号，提供返回本地导出；随机数、摘要、operationId均不能冒充服务编号。

拟议 `external.availability.read`、`external.drafts.read/save/remove`，只收上述白名单字段。保存核对连接身份、任务/来源/结果归属及revision，冲突要求重载。状态为页面 `loading → not-connected`，独立草稿 `clean → editing → saving → saved | failed`；保存成功只说明本机草稿已保存。取消不写，删除只删草稿，不虚构外部撤权。重启重读并复核失效引用，损坏/主版本不支持时不默认应用，不自动分享/监听/上传。

服务缺席是正常降级，不重试外网；宿主离线与服务未配置分开，存储失败保留编辑值并提供重试。缺S3/任务目录则相应草稿不能保存，不填样本。S3/S4只消费状态和真实本机导航，各自保存自己的领域数据，不共享包揽所有业务的草稿存储。

### 5.4 行为验收

1. 无服务打开144/145/164/168/170及135/124对接状态，不发网络请求/监听端口/造设备/链接/编号。
2. 合法草稿重开可读，服务仍未连接；无法通过URL参数或草稿把状态变已连接/已共享。
3. 跨用户任务/结果/来源拒绝；引用删除或不支持版本明确失效，不读取任意文件/传播凭据。
4. 取消、revision冲突、拒写不显示已保存；删草稿不改模型配置/任务正文。
5. 本地诊断导出成功仍无上传编号；匿名统计不能启用，本机用量查询不受影响。

## 6. 帮助与切片接口

帮助/指南是随产品静态内容，无用户持久化。29的指南保留真实四步；快捷键跳S7注册目标；问题诊断跳既有DiagnosticsCenter的手动检测或C15导出入口。关闭指南无偏好副作用，缺目标显示原因，不摆无响应按钮。指南只讲通用机制，不静态点名插件；目标名称/操作来自公共导航描述。

| 对接方  | 接口与文件所有权                                                                                                                                  |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| S1a/S1b | 依赖token、设置壳注册、集合壳、控件/状态/浮层、背景合成原语。S9提供页面导出/端口清单；公共RPC/导航/Tauri注册/打包资源接线交S1，不自行改全局文件。 |
| S3      | 稳定来源key/显示名/筛选目录及真实运行来源快照，不传密钥；135消费未连接态。                                                                        |
| S2      | 真实任务定位、父子归属、导入副本来源、未保存/导入导出忙碌事实；不把导入历史重新计消耗。                                                           |
| S6      | S9独占诊断子树，其他插件业务及manifest仍属S6；适配声明由S6配合，公共物化归S1/契约owner。更新只读中性忙碌事实。                                    |
| S7      | 快捷键导航、减少动态/透明和未保存偏好状态；日志策略独立文档，不改desktop-config。                                                                 |
| S8      | 99仅调用C15入口；清理后统计仅保留记录，不删用户导出；更新安排与清理安排独立。                                                                     |
| S4      | 124消费未连接态，不实现远程目录、不访问平台草稿。                                                                                                 |

## 7. 第二阶段有序实施计划

以下是未来改动清单，不在本阶段执行。文件均遵守新文件kebab-case（React组件例外）、≤500有效行及复杂度约束；测试import用@/，测数据契约/行为，不测文案、颜色或静态组件实现。

1. **规格与接口冻结。** 审阅本spec，核对S1a接口；在指挥指定路径补token改版/失败态事前设计附件。先决定§8公共问题，不自行写替代原语。共享改动清单交owner，不在本片并发修改。
2. **Red：C15。** 新增 `packages/topos-host/test/diagnostics/{selection,snapshot,export,log-policy}.test.ts`；插件新增 `packages/topos-plugin-automation/test/node/diagnostics/safe-export.test.ts`。覆盖作用域、白名单、字节一致、取消/崩溃/冲突，确认真实失败原因。
3. **Green：C15。** 新增宿主 `src/diagnostics/{selection,safe-entry,snapshot,export,log-policy,log-locations}.ts`，按必要修改 `src/health/log.ts`；不另造doctor判据。插件新增 `src/node/diagnostics/safe-export.ts`、修改 `src/surface/diagnostics/data/diagnostics-commands.ts` 和 `ui/{DiagnosticsExportSection,DiagnosticsPickerModal}.tsx` 接安全预览。原始导出不隐式升级为默认报告。
4. **Red→Green：C18。** 新增宿主 `test/usage/{records,query,csv}.test.ts` 和 `src/usage/{types,records,query,snapshot,csv}.ts`，按需修改 `test/observability-rpc.test.ts`、`src/observability-rpc.ts` 做窄转发；读取复用session-logs。用分叉种子/导入来源/来源重绑夹具守住重复计量。模型来源公共扩展由指挥指定owner修改core的 `src/{session/types,composition/agent,protocol/version}.ts`（AgentConfig与recordRunModel均在composition/agent.ts）及S3的宿主模型接线；实际宿主接线清单由S3冻结，S9不擅改。
5. **Red→Green：C16。** 新增宿主 `test/about/{components,licenses}.test.ts`、`test/update-preparation.test.ts` 和 `src/about/{components,licenses}.ts`、`src/update-preparation.ts`；壳新增 `src-tauri/src/{component-versions,local-update-preparation}.rs` 及同模块定向Rust用例。新增 `resources/licenses/index.json` 和实际许可文本，资源打包接线交S1。无可信制品/安装器时用例守住blocked，不造ready。
6. **Red→Green：C22。** 新增宿主 `test/external-drafts.test.ts`、`src/external-drafts.ts`，守住归属、revision、失效引用和零外部副作用。S3/S4只适配各自所属页面。
7. **Refactor。** 将C15/C18共用的不覆盖原子发布服务提到 `packages/topos-host/src/local-export.ts`；纯计算与IO分离，安全报告与原始回放分离。若核心模块登记/BDD映射需改，由指挥集成 `control/rules/core-modules.json` 等公共文件，不添加守卫豁免。
8. **Wire：页面与桥。** 新增app的 `features/diagnostics/ui/{HelpCenter,UsageGuideDialog,AboutCenter,AboutDetailsDialog,ComponentVersionsDialog,LicenseSourcesDialog,LocalUpdateDialog,UsageCenter,UsageHistoryCenter,RemoteConnectionCenter,SharedTasksCenter,RemoteScopeDraftDialog,TaskShareDraftDialog,DiagnosticsExportDialog,DiagnosticsPreviewDialog,DiagnosticsUploadUnavailable,LogPolicySection,LogLocationsDialog}.tsx`；新增 `data/{usage-commands,about-commands,diagnostics-export-commands,external-draft-commands}.ts`、`model/{usage-query,diagnostics-export,local-update,external-draft}.ts` 和对应kebab-case局部样式，修改feature的index.ts导出。桥接核心契约用例放 `test/features/diagnostics/{model,data}/` 镜像；静态指南/CSS不用镜像实现测试。给S1接线清单，S8挂99、S7导航、S3/S4状态消费；新代码无调用者不算完成。
9. **受影响验证。** 核心去重/作用域/快照各选有区分力的手工变异，记录失败数并逐字节恢复；运行相关Vitest文件及修改包typecheck/lint。核心跨层恢复/装配流程按测试规则新增或复用 `e2e/features/desktop-usage.feature`、`desktop-diagnostics-export.feature`，步骤文件随现有BDD组织核对，由指挥纳入选择映射；只跑受影响场景，不跑全仓。真机核对18场景亮暗/窄窗/键盘/文件选择/日志位置及平台降级。
10. **实施回执。** 第二阶段新增 `openspec/changes/topos-desktop-ux-v6/slices/s9.md`，列真实完成场景、未完成原因、公共接口、实际命令结果和设备证据。本阶段不提前写实施完成回执。

计划验证命令（均未执行；文件落地后按实际变更挑选）：

```sh
pnpm --filter @topos/host exec vitest run test/diagnostics test/usage test/about test/update-preparation.test.ts test/external-drafts.test.ts
pnpm --filter @topos/app exec vitest run test/features/diagnostics/model test/features/diagnostics/data
pnpm --filter @topos/plugin-automation exec vitest run test/node/diagnostics/safe-export.test.ts
pnpm --filter @topos/host typecheck
pnpm --filter @topos/host lint
pnpm --filter @topos/app typecheck
pnpm --filter @topos/app lint
```

修改插件/壳时补该包typecheck/lint及定向原生用例，不使用会触发整包准备构建的桌面test代替定向验证。公共契约验证由其owner按实际影响执行。设备证据需涵盖macOS/Windows真实日志位置、版本、文件选择取消/拒写、打开位置，以及亮暗/减少透明/减少动态效果；浏览器截图不算原生验收。

**明确不碰的文件：** S1的AppSettings、全局导航/token/背景、公共RPC与壳lib.rs注册；S2的对话/任务/首次使用/导入实现；S3的model-rpc.ts/model-doc.ts/选择器；S4技能、S5安装；S6诊断子树之外的业务及manifest；S7的desktop-config.ts/通用、安全、个性化及外观；S8扫描/归档/清理。core事件/协议/记账生产者、插件公开贡献与registry、忙碌互斥、打包配置如需改，先由指挥分配后串行实施；不以“只改几行”抢共享文件。无lockfile/依赖变更、无无关重构、无守卫放宽。

## 8. 待指挥裁决

1. **历史来源与质量事实。** 推荐批准可选run.model来源快照，由S3/公共运行时owner接线、抬协议次版本；旧记录永远unknown，不用当前档案回填。精确filled质量在另行协议扩展前保留未知说明；不批准来源扩展则C18来源维度只能部分完成。
2. **副本与清理后的统计口径。** 推荐分叉复用现有session.forked种子边界，S2冻结导入原始运行来源契约；采用「本机保留记录」政策，清理后总量可下降，不新增永久账本。如要求不可下降，须另定owner、幂等与迁移方案。
3. **安全导出与元数据贡献。** 推荐扩展既有diagnostic贡献的可选安全收集能力，而非替代probe/另造目录；字段白名单、取消和代际失效由公共契约owner冻结，S1物化，S9提供适配。组件/许可贡献同样串行分配；未接贡献不能私读插件目录。
4. **本地更新边界。** 推荐本轮只读制品检查、阻断原因、可撤销准备记录；可信格式/签名根/安装器/统一忙碌互斥缺席时不可安装，不替换或重启。若要求实际安装，需另定发行/回退owner与真机验收，不能以哈希冒充可信安装。
5. **崩溃准备和公共日志。** 推荐默认关闭，只有确认异常才留最小标记；无可靠用户归属的日志只取白名单启动/健康字段。壳异常桥交S1，缺桥明确不可用；保留现有来源轮转，不顺手统一按天删除。

本阶段验证边界：仅源码/图稿只读核对及spec结构、场景、改动范围核对，不执行产品验证。依赖恢复后已运行Sumi task、context与选定约束原文读取；命令提示共享状态读取回执无法记录，需指挥在沙箱外处理，不据此声称治理检查通过。遵守用户指令不运行boundary confirm、run check、测试或构建，不改其他文件。
