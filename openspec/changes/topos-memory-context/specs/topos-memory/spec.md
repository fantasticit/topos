# Topos Memory Specification

## ADDED Requirements

### Requirement: 记忆只有一个权威记录模型

系统 SHALL 使用包含稳定标识、修订、作用域、召回策略、正文、标签、来源和时间的
`MemoryRecord` 表示活动记忆。系统 MUST NOT 同时装配旧扁平记录或旧存储接口。

#### Scenario: 创建活动记录

- **WHEN** 调用方显式创建一条记忆
- **THEN** 返回修订为 1 的结构化记录
- **AND** 后续读取、检索、工具与控制面使用同一记录形状

### Requirement: 生命周期与召回策略正交

系统 SHALL 保留 `user / workspace / session / run` 四级作用域，并独立支持 `always / relevant`
召回策略。运行级记录 MUST 由每个 `RunContext` 独占。

#### Scenario: 并发运行

- **WHEN** 同一会话中两个运行分别写入运行级记忆
- **THEN** 每个运行只能读取自己的运行级记录
- **AND** 两个运行仍共享会话级记录

### Requirement: 持久记忆采用唯一的结构化目录

用户级与工作区级记忆 SHALL 使用 `manifest.json`、`records/`、`history/` 和 `proposals/`。
系统 MUST NOT 读取、迁移或检索旧 `memory.jsonl`，也 MUST NOT 使用带实现版本的并行目录。
稳定标识 MUST 在计算文件名之前按 UTF-8 字节数校验，并为派生前缀保留空间。

#### Scenario: 旧文件存在

- **WHEN** 记忆目录只有旧 `memory.jsonl`
- **THEN** 当前仓储返回空活动集
- **AND** 首次新写入直接创建当前清单与结构化记录
- **AND** 旧文件保持不变且不参与结果

### Requirement: 存储演进必须可判定

清单 SHALL 声明格式版本、最低读取器版本和记录模式版本；每份记录 SHALL 显式声明
`schemaVersion`。未知更高版本 MUST 返回 `unsupported-version` 并禁止写回。独立扩展 SHALL
只写入自己的命名 `extensions` 键。

#### Scenario: 未来格式

- **WHEN** 清单要求高于当前实现的读取器或记录模式
- **THEN** 读取和写入明确失败
- **AND** 未知文档一个字节不变

#### Scenario: 缺少记录版本

- **WHEN** 活动文档缺少 `schemaVersion`
- **THEN** 系统将其报告为损坏记录
- **AND** 不执行隐式旧格式归一

### Requirement: 修订更新必须防止丢失修改

更新和删除 SHALL 要求 `expectedRevision`。版本不符 MUST 返回 `revision-conflict`，不得覆盖当前
活动头。每次成功变更 SHALL 产生不可变历史；删除 SHALL 移除活动头并保留删除修订。

#### Scenario: 过期编辑

- **WHEN** 两个写者基于同一修订提交更新
- **THEN** 最多一个写者成功
- **AND** 失败写者收到当前修订冲突

### Requirement: 损坏记录必须隔离且可见

仓储扫描 SHALL 只接受稳定标识计算出的规范路径。损坏文档、非规范副本与嵌套备份 MUST 形成
结构化问题，不得冒充活动头；健康记录仍可供召回使用。

#### Scenario: 同一作用域中一条记录损坏

- **WHEN** 扫描同时遇到健康记录和非法 JSON
- **THEN** 扫描结果包含健康记录与损坏问题
- **AND** 自动召回降级使用健康记录并记录问题原因
- **AND** 记忆中心、控制面检索和模型工具继续返回健康记录并呈现损坏问题

### Requirement: 每轮只形成一个可审计上下文快照

自动召回 SHALL 只在本轮首个模型步骤执行，查询 SHALL 只取本轮新认领的用户输入。后续工具步骤
MUST 复用同一快照，不得回退到上一轮消息重新检索。

#### Scenario: 工具循环

- **WHEN** 同一轮包含多个模型步骤和工具结果
- **THEN** 仓储检索只执行一次
- **AND** 所有步骤看到同一组记录与修订

### Requirement: 快照必须替换而非追加

记忆事件 SHALL 投影到固定命名槽。新轮快照 SHALL 替换旧快照，空快照 SHALL 清除该槽；它
MUST NOT 遮蔽真实对话或其他插件投影。压缩遮蔽后 SHALL 只重放同一份已记录快照。

#### Scenario: 新轮无命中

- **WHEN** 上一轮有召回而新轮没有命中
- **THEN** 新轮写入空快照事件
- **AND** 模型请求不再包含上一轮记忆

### Requirement: 模型可见内容必须完整记录

`topos.memory.context` 载荷 SHALL 包含精确注入文本、查询、运行/轮次标识、记录引用、命中理由、
预算、截断与降级信息。投影器 SHALL 只搬运事件载荷中的正文。

#### Scenario: 会话重放

- **WHEN** 从会话日志重建模型请求
- **THEN** 记忆正文与原请求逐字一致
- **AND** 不需要访问仓储或重新执行检索

#### Scenario: 旧记忆注入事件

- **WHEN** 产品回放包含旧 `memory.injected` 事件
- **THEN** 该记录明确标为仅供历史核对
- **AND** 界面说明它不会用于新的模型回复

### Requirement: 会话召回界面必须渐进披露

会话中的记忆召回记录 SHALL 默认收起，展开后 SHALL 只显示实际采用的记忆正文。标准界面 MUST
NOT 展示内部注入协议、记录标识、修订、作用域、召回策略、来源枚举、命中理由、token 预算或
降级代码。正常空快照 SHALL 保持不可见；预算裁切或检索降级 SHALL 以可理解的异常状态展示。

#### Scenario: 正常召回

- **WHEN** 本轮成功采用一条或多条记忆
- **THEN** 会话中显示一行默认收起的召回记录
- **AND** 用户展开后只看到记忆正文
- **AND** 用户可通过指针与键盘切换展开状态

#### Scenario: 没有召回

- **WHEN** 本轮没有命中且没有发生召回异常
- **THEN** 会话中不显示空卡片
- **AND** 空快照仍写入会话日志并清除旧上下文槽

#### Scenario: 召回异常

- **WHEN** 预算裁切或可选检索后端失败
- **THEN** 会话中显示用户可理解的影响说明
- **AND** 标准界面不显示内部错误码或审计字段

### Requirement: 召回必须有本地基线与确定预算

系统 SHALL 始终纳入 `always` 记录，并以 BM25、短语、标识和标签信号检索 `relevant` 记录。
配置 embedding 时 SHALL 用 RRF 合并名次；失败或超时 SHALL 降级到本地基线。选择 SHALL 按
完整记录受 token 预算约束，不得截断半条记录。

#### Scenario: embedding 超时

- **WHEN** 查询向量在期限内未返回
- **THEN** 轮次继续使用词法结果
- **AND** 快照记录结构化降级原因

### Requirement: 后台整理不得自动改变正式记忆

后台整理 SHALL 默认关闭。启用后只可通过持久工作项生成 `MemoryProposal`；候选在用户接受前
MUST NOT 修改正式仓储。接受更新或删除时目标修订已变化，候选 SHALL 转为 `stale`。

#### Scenario: 候选未审核

- **WHEN** 整理器生成增加、更新或删除建议
- **THEN** 正式记忆字节保持不变
- **AND** 用户可查看理由与来源日志区间

### Requirement: 用户维护记录必须通过候选更正

模型只能直接更新或删除自己写入的记录。对用户维护的长期记录，工具 SHALL 创建带理由和来源
区间的候选，不得直接修改。

#### Scenario: 模型请求修改用户记录

- **WHEN** 模型对来源为 `user` 的记录调用更新工具
- **THEN** 工具返回待审核候选
- **AND** 原活动头及其修订保持不变

### Requirement: 两个组合根必须使用同一机制

CLI 与桌面 Host SHALL 装配同一 `MemoryRepository`、召回器和工具面。候选整理器只有在功能启用、
整理模型已绑定且工作项能力可用时安装。

#### Scenario: 未绑定可选模型

- **WHEN** 未配置 embedding 或 organizer 模型
- **THEN** 本地存储、BM25、显式写入与人工管理正常可用
- **AND** 系统不把整项记忆能力标记为不可用
