# 协作中心：Agent 小队与外部 Agent

## ADDED Requirements

### Requirement: Agent 小队以卡片网格与详情弹窗呈现

「Agent 小队」这一档 SHALL 与「Agent」那一档共用同一套呈现：卡片网格 + 点开的详情弹窗。
这份呈现由宿主经 `SurfaceContext.teamCatalogSlot` 递进来；该位置 SHALL 是一个渲染函数，
入参含 `editActionOf` 与 `revision` 两格。

![UX-01 Agent 小队卡片网格](../../assets/ux-01-squad-grid.png)

![UX-02 小队详情弹窗](../../assets/ux-02-squad-detail.png)

（版本 v1 · 2026-09-18 · 初稿 · 设计源 `assets/mock.html`）

#### Scenario: 宿主给了这块目录

- **WHEN** 宿主递进 `teamCatalogSlot`
- **THEN** 这一档正文 SHALL 渲染宿主那块目录，不再渲染一行一条的列表

#### Scenario: 宿主不给这块目录

- **WHEN** 宿主没有递 `teamCatalogSlot`
- **THEN** 这一档 SHALL 退回既有的一行一条列表，且「组建 Agent 小队」入口仍在
- **AND** 这不是一处错误，界面上不摆任何「暂无」或失败提示

#### Scenario: 「组建 Agent 小队」入口不随目录一起外置

- **WHEN** 这一档由宿主那块目录填充
- **THEN** 「组建 Agent 小队」按钮 SHALL 仍由这一屏自己的标题头提供

### Requirement: 编辑入口只出现在工作区自己那几支小队上

判据 SHALL 只有一处（`teamEditable`：`removable === true && source !== 'package'`）。

#### Scenario: 工作区的小队

- **WHEN** 一张卡的来源是 `team-md` 且可移除
- **THEN** 卡上 SHALL 有编辑入口，点下去进入该小队的编辑表单（先读回原配置）

#### Scenario: 随应用提供的小队

- **WHEN** 一张卡的来源是 `package`
- **THEN** 卡上 SHALL 没有编辑入口（包里没有 `TEAM.md`，`team.save` 也只写工作区）

#### Scenario: 编辑按钮不连带打开详情

- **WHEN** 用户点卡上的编辑按钮
- **THEN** SHALL 只进入编辑表单，不同时打开详情弹窗

### Requirement: 在这一屏上改动小队之后目录重新取一次

#### Scenario: 存了一支新小队

- **WHEN** 组建表单保存成功
- **THEN** 递给宿主的 `revision` SHALL 变化，宿主据此重新取一次可召唤目录

## MODIFIED Requirements

### Requirement: 组建 Agent 小队表单

表单 SHALL 按两栏版式呈现：左列「基本信息」与「目录展示」，右列「小队成员」与「可添加的 Agent」。
「试试这样问我」SHALL 是可增删的多行输入，「擅长领域」保持标签输入。

![UX-03 组建表单](../../assets/ux-03-team-builder.png)

（版本 v1 · 2026-09-18 · 初稿 · 设计源 `assets/mock.html`）

#### Scenario: 添加与删除示例问题

- **WHEN** 用户点「添加一条」
- **THEN** SHALL 多出一行空输入框
- **WHEN** 用户点某一行的删除
- **THEN** SHALL 只移除那一行，其余各行的内容不动

#### Scenario: 空行不进盘

- **WHEN** 保存时某几行是空串或只有空白
- **THEN** 发出去的配置里 SHALL 不含这几行

#### Scenario: 一条都没有时整栏缺席

- **WHEN** 保存时一条非空的示例问题都没有
- **THEN** 发出去的配置里 SHALL 没有 `quickPrompts` 这一栏（空表与没写不是一回事）

#### Scenario: 编辑时回填成多行

- **WHEN** 用户编辑一支已写了若干条示例问题的小队
- **THEN** 每一条 SHALL 各占一行输入框

### Requirement: 接入远程 Agent 走弹窗

「外部 Agent」这一档 SHALL 只摆宿主递进来的命令行配置面，接入远程 SHALL 收进由那一档顶部
「接入远程」按钮打开的弹窗。弹窗外壳 SHALL 用既有的 `AppModal`。

![UX-04 外部 Agent](../../assets/ux-04-external-agents.png)

![UX-05 接入远程弹窗](../../assets/ux-05-remote-modal.png)

（版本 v1 · 2026-09-18 · 初稿 · 设计源 `assets/mock.html`）

#### Scenario: 那一档缺省不摆接入表单

- **WHEN** 用户切到「外部 Agent」
- **THEN** 接入远程的表单 SHALL 不在场，只有那枚「接入远程」按钮

#### Scenario: 连接检查四步与失败路径

- **WHEN** 弹窗打开
- **THEN** 连接检查那四步 SHALL 全部在场，未完成的步骤各自说清在等什么
- **WHEN** 测试连接失败
- **THEN** 失败原因 SHALL 原样摆在弹窗里，已填内容不清空

#### Scenario: 关闭弹窗时正在飞的检查

- **WHEN** 用户在一次连接检查还没回来时关掉弹窗
- **THEN** 那次检查的结果 SHALL 不再写回界面
- **AND** 再次打开时连接检查 SHALL 从第一步开始
