# 定时任务按任务放开只读网络取用

> **状态：初稿，待用户确认**（v1，2026-10-16）。设计与理由见 `../../design.md`；UX 初稿见 `../../assets/`，
> 设计源 `../../assets/network-read-v1.html`。以下需求在用户确认前不实现。

![S-ANR-2 编辑页 · 开启（亮）](../../assets/ux-network-read-v1-editor-on-light.png)
![S-ANR-3 任务卡片 · 关 / 开对照（亮）](../../assets/ux-network-read-v1-cards-light.png)

## ADDED Requirements

### Requirement: 预批准携带只读网络取用维度

core 的无人值守预批准 SHALL 带一个 `networkAccess` 维度，取值只有 `'none'` 与 `'read'`；解析时缺省为 `'none'`，
其它任何值 SHALL 使整份预批准被拒绝。

#### Scenario: 旧调用方不传这一格

- **WHEN** 以 `{ approvedMode: 'read-only', allowedViolations: [] }` 解析预批准
- **THEN** 结果的 `networkAccess` 为 `'none'`

#### Scenario: 非法取值整份拒绝

- **WHEN** 以 `networkAccess: true`（或 `'READ'`、`null`）解析预批准
- **THEN** 抛出 `PreapprovalError`，错误码为 `MALFORMED_PREAPPROVAL`

### Requirement: 标准模式下按预批准放行无人值守的只读网络取用

审批策略 SHALL 在标准模式、无人值守、预批准 `networkAccess` 为 `'read'`、工具声明 `networkAccess: 'read'`、
目标为 `network` 且没有边界越界时放行，决策来源为 `task-preapproval`。其余条件下的判定 SHALL 与本需求之前相同。

#### Scenario: 开启后放行

- **WHEN** 标准模式下一次无人值守运行（预批准 `'read'`）调用声明只读的工具访问 `network` 目标
- **THEN** 放行，来源 `task-preapproval`，成因 `preapproved`

#### Scenario: 未开启仍拒

- **WHEN** 同上但预批准为 `'none'`
- **THEN** 拒绝，来源 `no-channel`

#### Scenario: 未声明只读的工具仍拒

- **WHEN** 预批准 `'read'`，工具未声明 `networkAccess`，目标为 `network`
- **THEN** 拒绝，来源 `no-channel`

#### Scenario: 带越界的出网仍拒

- **WHEN** 预批准 `'read'`，调用带 `network.egress` 越界
- **THEN** 拒绝，来源 `no-channel`

#### Scenario: 拒绝规则优先

- **WHEN** 预批准 `'read'`，目标主机命中按主机名的拒绝规则（含子域名）
- **THEN** 拒绝，来源 `deny-rule`

#### Scenario: 严格模式不受影响

- **WHEN** 严格模式下，预批准 `'read'`，声明只读的工具访问 `network` 目标
- **THEN** 拒绝，来源 `no-channel`

#### Scenario: 有人值守不变

- **WHEN** 有人值守的标准模式运行调用声明只读的工具访问 `network` 目标
- **THEN** 放行，来源 `mode-policy`（与本需求之前相同）

### Requirement: 定时任务的「允许读取网页」

定时任务 SHALL 有一项「允许读取网页」，缺省关闭；任务文档缺这一格时视为关闭，不是布尔值时 SHALL 判为坏文档。
开启的任务到点运行时，预批准的 `networkAccess` SHALL 为 `'read'`；关闭时为 `'none'`。

#### Scenario: 旧任务视为关闭

- **WHEN** 读取一份没有 `networkRead` 的任务文档
- **THEN** 任务的 `networkRead` 为 `false`，到点运行的预批准为 `'none'`

#### Scenario: 开启后到点运行可读取网页（端到端，桌面宿主）

- **WHEN** 一条 `networkRead: true` 的任务在标准模式的工作区里到点运行并调用一件声明只读的网络工具
- **THEN** 该调用被放行，会话里记有来源为「任务预批准」的审批记录

#### Scenario: 派出的子代理继承

- **WHEN** 上述任务派出的子代理调用同一件声明只读的网络工具
- **THEN** 判定与父运行相同（预批准随 `preapproval` 继承）

### Requirement: 模型的工具不能更改「允许读取网页」

`automation_create` 与 `automation_update` 的参数 SHALL NOT 包含这一项；`automation_update` 只修改名称、启停、触发时间、时区、宽限窗、生效区间、投递目标时 SHALL 保留盘上已有的值，修改指令、工作区、召唤对象、模型档案或执行权限档位时 SHALL 将其复位为关闭。

#### Scenario: 只改名字不动开关

- **WHEN** 对一条 `networkRead: true` 的任务调用 `automation_update` 只改名称
- **THEN** 落盘后 `networkRead` 仍为 `true`

#### Scenario: 参数里塞这一格被拒

- **WHEN** 调用 `automation_create` 或 `automation_update` 时入参带 `networkRead`（任何取值）
- **THEN** 工具以参数错误失败，盘上任务不变（创建时不被创建）

#### Scenario: 模型改写指令时开关复位

- **WHEN** 对一条 `networkRead: true` 的任务调用 `automation_update` 修改 `prompt`（或 `workspaceId`、`summon`、`modelProfileId`、`approvedMode`）
- **THEN** 落盘后 `networkRead` 为 `false`，回执说明已关闭

### Requirement: 界面呈现（S-ANR-1 至 S-ANR-5）

编辑页「执行权限」一块 SHALL 在两档单选之后提供「允许读取网页」开关及说明；开与关不改变说明文字。
任务卡片与详情 SHALL 在关闭时不显示任何新增内容，开启时只在「执行权限」那一格的值上注明。

#### Scenario: 关闭时卡片不变

- **WHEN** 一条关闭了该项的任务显示在列表中
- **THEN** 卡片上没有任何与网页读取相关的内容

#### Scenario: 开启时并入既有一格

- **WHEN** 一条开启了该项的任务显示在列表或详情中
- **THEN** 「执行权限」那一格的值注明可读取网页，且卡片上没有另起的行或标记
