## Purpose

让长驻进程（`Bash` 的 `runInBackground` 起的那些）从「只有模型看得见」变成
**用户看得见、停得掉**：转录里那三次调用的正文上屏，活动面板上多一节「后台进程」，
运行中的那几条各带一个显式确认的停止入口。

## ADDED Requirements

### Requirement: 后台那三次调用的正文走进度通道

`BackgroundOutput`、`BackgroundKill`，以及 `Bash` 的后台启动分支，在**成功**时
MUST 把它们返回给模型的 `output` **原样**发一份到 `ToolContext.progress`
（协议 `tool.progress`）。

- 发出去的字符串 MUST 与同一次调用返回的 `output` 是**同一个值**，MUST NOT 是
  另行拼出来的第二份文本。
- 失败那一档 MUST NOT 发——失败原因走 `tool.finished` 的 `error`，界面已有一处摆它。
- 通道缺省（宿主不接进度）时这三处 MUST 照常工作。

#### Scenario: 读一条后台进程时，界面拿到的与模型拿到的是同一段正文

- **WHEN** 模型调用 `BackgroundOutput` 并给了一个存在的进程标识
- **THEN** 进度通道上收到的那一段 MUST 逐字等于该次调用返回的 `output`
- **AND** 其中 MUST 含有这条进程的命令原文

#### Scenario: 不给标识的那张清单同样走通道

- **WHEN** 模型调用 `BackgroundOutput` 且不给标识
- **THEN** 进度通道上收到的那一段 MUST 逐字等于该次调用返回的清单正文

#### Scenario: 起一条后台进程时，那段回执也上屏

- **WHEN** 模型用 `runInBackground` 起一条命令
- **THEN** 进度通道上收到的那一段 MUST 逐字等于该次调用返回的 `output`

#### Scenario: 给了一个不存在的标识

- **WHEN** `BackgroundOutput` 或 `BackgroundKill` 收到一个不存在的进程标识
- **THEN** 进度通道上 MUST 一个字都没有

### Requirement: 宿主的后台进程控制面

宿主 MUST 提供两条控制面方法，两条都 MUST 要求 `sessionId`，MUST NOT 猜"当前那条会话"。

- `session.background.list` 回这条会话上的每一条，**含已收场的**，每一条 MUST 带
  进程标识、命令原文、状态、起始时刻，并在有时带退出码与收场原因。
- `session.background.kill` 收 `processId`，回停掉之后那一条的样子。

只读那条 MUST NOT 为一条还没有注册表的会话**新建**一份——按秒来问的查询用
「没有就新建」的取法，会在宿主里留下永不回收的空记录。

#### Scenario: 列出这条会话上的后台进程

- **WHEN** 客户端调 `session.background.list` 并给出一条起过后台进程的会话
- **THEN** 回的每一条 MUST 带命令原文、状态与起始时刻

#### Scenario: 没跑过后台进程的会话

- **WHEN** 客户端调 `session.background.list` 并给出一条没起过后台进程的会话
- **THEN** MUST 回空清单
- **AND** 宿主上这条会话 MUST 仍然没有自己的那份注册表

#### Scenario: 停掉一条

- **WHEN** 客户端调 `session.background.kill` 并给出一条正在运行的进程
- **THEN** 那一条 MUST 落终态，回的那份 MUST 说得出它此刻的状态与命令

#### Scenario: 那条进程已经不在了

- **WHEN** 客户端调 `session.background.kill` 并给出一个不存在的进程标识
- **THEN** MUST 回一条失败，领域码 `BACKGROUND_PROCESS_GONE`
- **AND** 消息 MUST 含有「下一步做什么」那一段

#### Scenario: 停掉一条已经收场的

- **WHEN** 客户端调 `session.background.kill` 并给出一条已经收场的进程
- **THEN** MUST NOT 报错——用户要的结果本来就已经成立

### Requirement: 活动面板上的「后台进程」一节

活动面板的**两种形态**（通用形态 `GenericDock` 与团队形态 `TeamActivityPanel`）
MUST 各挂一节「后台进程」，且 MUST 挂的是**同一个组件**，MUST NOT 各写一份渲染。

两种形态按构造互斥（`ActiveDock` 只判形态，渲染其一），因此同一条进程在一屏里
MUST NOT 出现两次。

- 一条后台进程都没有时，这一节 MUST NOT 渲染，MUST NOT 摆「暂无」。
- 面板没有其它未完成条目、却有后台进程时，面板 MUST 仍然渲染，只摆这一节。
- 运行中的 MUST 排在终态的前面。
- 终态的那些 MUST 降一档对比度、MUST NOT 摆停止入口，且 MUST 至多摆 3 条；
  被省略的 MUST 用一行如实说出省了多少。
- 节头的计数 MUST 只数运行中的那几条。

#### Scenario: 列出运行中与已结束

- **WHEN** 这条会话上有两条运行中、一条已结束的后台进程
- **THEN** 三条都 MUST 出现，运行中的两条在前
- **AND** 节头的计数 MUST 是 2

#### Scenario: 终态多于三条

- **WHEN** 终态的后台进程多于三条
- **THEN** MUST 至多摆 3 条
- **AND** MUST 有一处说出还有几条没摆

#### Scenario: 一条都没有

- **WHEN** 这条会话上一条后台进程都没有
- **THEN** 这一节 MUST NOT 渲染

#### Scenario: 团队形态

- **WHEN** 这一段带着团队，且这条会话上有运行中的后台进程
- **THEN** 团队活动面板上 MUST 有这一节
- **AND** 它 MUST 与通用形态上那一节是同一个组件

### Requirement: 后台进程那一节的显示内容

- 命令 MUST **原样**显示，MUST NOT 改写、翻译或摘要。
- 进程标识（`bg_1` 这类）MUST NOT 出现在任何面向用户的文字里，包括可见文案、
  `title` 与 `aria-label`。
- 状态 MUST 至少两处表达（形状或文字）再加颜色，MUST NOT 只靠颜色。
- 状态的判据 MUST 只有一处（注册表给出的那个值），形状、文字与色调 MUST 读同一个值。

#### Scenario: 命令原样显示

- **WHEN** 一条后台进程的命令是一串带参数的命令行
- **THEN** 屏幕上 MUST 能读到这串命令的原文

#### Scenario: 不吐内部标识

- **WHEN** 这一节渲染了任意多条后台进程
- **THEN** 屏幕上的任何文字、`title` 与 `aria-label` 里 MUST NOT 出现进程标识

### Requirement: 停止一条后台进程

停止 MUST 先经过一次显式确认，确认句 MUST 说清这个动作的代价（进程与它派生出的
子进程被终止、未写完的输出丢失、无法恢复）。

- 停止成功后，那一行 MUST 原地改写成终态，MUST NOT 让列表重排。
- 停止失败时 MUST 摆一条三段式的消息：发生了什么、为什么、下一步做什么。
- 外部原因（宿主的原文）MUST 原样标明出处，MUST NOT 翻译或改写。
- 终态的那几条 MUST NOT 有停止入口。

#### Scenario: 确认之后才真的停

- **WHEN** 用户点了一条运行中进程的停止入口
- **THEN** MUST 先出现确认
- **AND** 在确认之前 MUST NOT 向宿主发出任何停止请求

#### Scenario: 取消

- **WHEN** 用户在确认里选择取消
- **THEN** MUST NOT 向宿主发出停止请求
- **AND** 那一行 MUST 保持原状

#### Scenario: 停止失败

- **WHEN** 停止请求失败
- **THEN** MUST 摆一条含有「下一步做什么」那一段的消息
- **AND** 那一行 MUST 仍然是运行中，停止入口 MUST 仍然在

#### Scenario: 终态没有停止入口

- **WHEN** 一条后台进程已经收场
- **THEN** 它那一行 MUST NOT 有停止入口
