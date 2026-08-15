## Purpose

长活的 Node 宿主把组合根、多会话并行与 agent 通道收口：界面只投影，循环与沙箱永远在 OS 进程里跑。

## ADDED Requirements

### Requirement: 宿主拥有运行，界面只订阅

宿主 SHALL 在进程内持有全部进行中的会话与 run。界面切走、卸载转录或暂时 detach 时，MUST NOT 中止该会话上未结束的 run。关闭或归档一个会话时，宿主 SHALL 先中止该会话进行中的 run，再释放会话锁。

#### Scenario: 切走会话 run 继续

- **GIVEN** 会话 A 上有一场进行中的 run
- **WHEN** 界面改为显示会话 B 且对 A 发出 detach
- **THEN** 会话 A 的 run 继续执行，AND 宿主仍接受该 run 的工具与模型流量

#### Scenario: 归档会话先中止

- **GIVEN** 会话 A 上有一场进行中的 run
- **WHEN** 用户归档或关闭会话 A
- **THEN** 该 run 以中止收尾，AND 随后释放 A 的会话锁

### Requirement: 多会话并行，会话内串行

同一工作区下宿主 SHALL 允许若干会话同时各有一场 run。同一会话内 MUST 至多一场未结束的 run；新的用户输入在该场结束前 MUST 排队或被拒绝，不得叠跑。

#### Scenario: 两会话同时跑

- **GIVEN** 工作区 W 上会话 A 与会话 B 均空闲
- **WHEN** 两边几乎同时各提交一句
- **THEN** 两场 run 并行执行，AND 各自的事件流互不混写入对方会话日志

#### Scenario: 同一会话不叠跑

- **GIVEN** 会话 A 上已有一场未结束的 run
- **WHEN** 再对该会话提交一句
- **THEN** 不开始第二场 run，直到前一场结束或该输入被明确拒绝

### Requirement: 会话锁

对每一个 `sessionId`，宿主 SHALL 持有互斥锁。锁存在期间，另一个宿主 MUST NOT 向同一会话的事件流写入。锁文件或锁记录 MUST 可被其他进程观测（含占有者身份），以便日后 CLI 拒绝抢写。

#### Scenario: 同会话第二写者失败

- **GIVEN** 桌面宿主已锁住会话 S
- **WHEN** 另一进程请求成为 S 的写者
- **THEN** 请求失败，AND 失败信息表明 S 正被占用

#### Scenario: 不同会话互不阻塞

- **GIVEN** 桌面宿主已锁住会话 S1
- **WHEN** 同一工作区打开会话 S2
- **THEN** S2 加锁成功并可以开始 run

### Requirement: Agent 通道保持协议帧原样

宿主与界面之间的 agent 通道 SHALL 使用信封携带 `sessionId`，内层载荷 MUST 是未改动的协议帧（event / request / reply / interrupt / resume）。MUST NOT 把 `sessionId` 写进协议 `FrameBase`。每个会话的 `seq` 与 `resume{fromSeq}` MUST 独立计数。即使界面未订阅该会话，宿主 SHALL 继续按状态通道报告该会话的阶段（空闲 / 运行中 / 等输入 / 错误）。

#### Scenario: 重连只补差量

- **GIVEN** 会话 S 的一场 run 正在进行，界面已呈现至序号 N
- **WHEN** 界面以 `fromSeq = N` 重新 attach
- **THEN** 宿主只补发大于 N 的帧，AND 已呈现内容不被当成新帧再发一遍

#### Scenario: 后台会话仍推阶段

- **GIVEN** 会话 S 需要一次权限审批，界面当前未订阅 S
- **WHEN** 审批请求到达宿主
- **THEN** 状态通道把 S 标为「等输入」，AND 审批超时时钟在宿主上走而不是在界面上走

### Requirement: 跨会话写锁

同一工作区、不同会话对同一真实路径的写入类工具（整文件写与精确替换）SHALL 互斥。抢不到锁时 MUST 把结果返回给模型（可据此换路），MUST NOT 因此中止整场 run，MUST NOT 把它计入工具失败预算。只读工具 MUST NOT 被该锁挡住。

#### Scenario: 两会话改同一文件

- **GIVEN** 会话 A 正在写入文件 F
- **WHEN** 会话 B 的写入类工具也以 F 为真实路径
- **THEN** B 得到「文件正忙」类工具结果，AND B 的 run 继续

#### Scenario: 读不被写锁挡住

- **GIVEN** 会话 A 正在写入文件 F
- **WHEN** 会话 B 读取 F
- **THEN** 读取照常执行

### Requirement: 并发预算

宿主 SHALL 限制同时进行的 run 数与子进程数。新建 run 在 run 预算打满时 MUST 排队并在该会话阶段上可见，MUST NOT 静默丢弃。子进程预算打满时 MUST 让该次工具调用以可恢复结果返回（模型能收手），MUST NOT 把它当成「工具从未执行」从而拆掉整场 run。超出预算 MUST 能以协议已有的配额类边界表达，不得另发明一种线上帧。

#### Scenario: run 打满则排队

- **GIVEN** 同时进行的 run 已达上限
- **WHEN** 另一个空闲会话提交一句
- **THEN** 该会话显示等待，AND 有空位后才开始 run

#### Scenario: 进程打满不拆会话

- **GIVEN** 子进程数已达上限
- **WHEN** 一场 run 再发起需起进程的工具
- **THEN** 该工具返回可恢复结果，AND 该 run 不被标为因「从未执行」而终止

### Requirement: 监听只在本机回环

控制面与 agent 通道 MUST 只绑定回环地址，MUST 用与窗口生命周期绑定的凭证拒绝未持有凭证的连接。MUST NOT 在未认证的情况下接受来自本机其他进程的写操作。

#### Scenario: 无凭证被拒

- **WHEN** 未持有凭证的客户端连接控制面或 agent 通道
- **THEN** 连接或首个写请求被拒绝

#### Scenario: 不监听所有接口

- **WHEN** 宿主启动完成
- **THEN** 控制面与 agent 通道未绑定非回环地址
