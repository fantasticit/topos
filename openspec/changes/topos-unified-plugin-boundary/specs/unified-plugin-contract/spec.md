# 统一插件契约规范

## ADDED Requirements

### Requirement: 唯一插件身份

系统 SHALL 只接受 `toposPlugin` 作为插件 manifest 身份。内置插件、用户安装插件、连接器提供方和通道提供方 SHALL 使用同一 schema 与版本协商规则。

#### Scenario: 两种来源使用同一契约

- **GIVEN** 同一个插件分别由 bundled catalog 与 installed discovery 提供
- **WHEN** 系统解析并激活这两个候选项
- **THEN** 两者 SHALL 产生相同的贡献集合与生命周期行为
- **AND** 来源差异 SHALL 只影响信任、分发和移除策略

#### Scenario: 不兼容主版本

- **GIVEN** 插件声明了宿主不支持的插件协议主版本
- **WHEN** 宿主发现该插件
- **THEN** 宿主 SHALL 拒绝激活
- **AND** SHALL 返回结构化的不兼容诊断
- **AND** SHALL NOT 执行插件入口代码

### Requirement: 声明与激活分离

插件 manifest SHALL 静态声明发现、权限、依赖、界面入口和配置 schema；插件入口 SHALL 通过统一 registrar 动态注册运行时贡献。宿主 SHALL NOT 为某个具体插件补写贡献描述。

#### Scenario: 未执行代码即可展示授权信息

- **GIVEN** 一个尚未获信任的 installed 插件
- **WHEN** 用户查看插件详情
- **THEN** 系统 SHALL 从 manifest 展示名称、版本、来源、权限与依赖
- **AND** SHALL NOT 为展示这些信息执行插件代码

#### Scenario: 动态贡献只能经 registrar 注册

- **GIVEN** 一个已获信任并启用的插件
- **WHEN** 插件激活
- **THEN** 工具、提示词、事件处理器、执行体与后台任务 SHALL 经统一 registrar 注册
- **AND** 每次注册 SHALL 返回归属于该插件和作用域的撤销句柄

### Requirement: 行为、迁移与历史兼容入口分离

manifest MAY 分别声明 `runtime.entry`、`migration.entry` 与 `compat.entry`。`runtime.entry` 负责可启停的
行为贡献；`migration.entry` 只迁移声明过的旧数据源；`compat.entry` 只物化历史事件。后两者 SHALL
受摘要授信控制但 SHALL NOT 依赖插件 enabled，也 SHALL NOT 获得 runtime registrar。

#### Scenario: 未授信 installed 插件带迁移入口

- **GIVEN** installed 插件声明了 `migration.entry` 与旧数据源
- **AND** 当前内容摘要尚未获批
- **WHEN** discovery 读取 manifest
- **THEN** 系统 MAY 展示迁移需求但 SHALL NOT 执行任何插件入口代码
- **AND** 旧数据 SHALL 保持不变

#### Scenario: disabled 插件物化历史事件

- **GIVEN** bundled 插件已受信、行为状态为 disabled 且声明 `compat.entry`
- **WHEN** host 为旧会话生成投影物化 receipt
- **THEN** compat 入口 SHALL 只取得旧事件读取与追加通用 receipt 的受限上下文
- **AND** SHALL NOT 注册工具、控制、网络、后台服务或 app effect

### Requirement: 零平台侵入

在使用现有稳定插件协议与平台能力的前提下，新增、删除或升级插件 SHALL NOT 要求修改
`@topos/core`、`@topos/host`、`@topos/app`、`@topos/cli` 或 `topos-desktop` 的任何包内文件。

#### Scenario: 新增完整垂直插件

- **GIVEN** 一个夹具插件声明了工具、提示词、配置、模型绑定和界面面板
- **WHEN** 仅把该插件加入 bundled catalog 输入或 installed 插件目录
- **THEN** 系统 SHALL 能发现、授权、启用、调用、展示、禁用并卸载该插件
- **AND** core、host、app、cli、desktop SHALL 无需增加 import、插件 id、路由、图标表或 RPC

#### Scenario: 平台原语不足

- **GIVEN** 新插件所需能力无法由任何现有稳定平台原语表达
- **WHEN** 设计者决定扩展平台协议
- **THEN** 该修改 SHALL 被定义为通用平台能力变更
- **AND** SHALL 证明它在零插件时就是平台固有职责，或已有两个相互独立的真实生产消费者
- **AND** 测试夹具 SHALL NOT 被计为真实消费者
- **AND** SHALL NOT 以具体插件 id 或领域类型进入 core、host、app、cli、desktop

### Requirement: 插件代码物理归属插件

插件的领域类型、codec、projector、reducer、配置迁移器、后台生命周期、RPC、页面、renderer、store、
hook 与用户文案 SHALL 物理位于 manifest-bearing 插件包。平台包整棵目录（含测试、gallery/story、
fixture、构建脚本、Vitest alias、类型声明与 package metadata）中的 type-only import、dynamic import、
re-export、wrapper、adapter、复制实现或单插件伪通用分支 SHALL 同样视为侵入。

#### Scenario: 具体插件包完全不可解析

- **GIVEN** 构建环境移除了全部带 `toposPlugin` manifest 的业务插件与 provider 包
- **WHEN** 分别对 core、host 与 app 执行构建、类型检查和包内测试
- **THEN** 三个包 SHALL 全部成功
- **AND** host SHALL 能以空 catalog 启动
- **AND** app SHALL 能呈现不含插件路由、设置、命令或转录卡的空插件 shell

#### Scenario: 复制领域 reducer 规避 import 门禁

- **GIVEN** 开发者把某插件 reducer 复制到 app 并删除插件 import
- **WHEN** AST 所有权与构建产物领域字节门禁运行
- **THEN** 门禁 SHALL 失败
- **AND** 诊断 SHALL 指向对应插件 ledger 所有者

#### Scenario: 把插件代码洗入 manifest-free shared 包

- **GIVEN** 开发者把 tool 文案表、领域 DTO 或 reducer 搬入 `@topos/ui`、公共插件 API 包或其他
  manifest-free workspace 依赖，再由 app/host 间接 import
- **WHEN** 保护集合的完整代码与类型依赖闭包门禁运行
- **THEN** 门禁 SHALL 失败
- **AND** 单消费者中性命名 SHALL NOT 改变该代码的插件所有权

#### Scenario: 新增伪通用平台原语

- **GIVEN** 新原语只有一个具体插件真实使用且不是宿主固有职责
- **WHEN** 平台边界评审运行
- **THEN** 该原语 SHALL 被拒绝进入 core、host 或 app
- **AND** 测试 fixture SHALL NOT 被计为第二个消费者

### Requirement: 依赖图与插件槽

插件 SHALL 通过 manifest 声明运行时硬依赖，通过拥有者插件声明的 extension slot 进行插件间扩展。core SHALL 只路由不透明槽键、注册值和生命周期，不得拥有领域插件类型。

#### Scenario: 扩展工作项执行者

- **GIVEN** work 插件声明了执行者 extension slot
- **AND** subagent 插件向该槽注册实现
- **WHEN** 两个插件均激活
- **THEN** work 插件 SHALL 能解析该实现
- **AND** core 与 host SHALL 不包含 subagent 指派类型或分支

#### Scenario: 缺失硬依赖

- **GIVEN** 插件声明了未安装或未启用的硬依赖
- **WHEN** 系统计算激活图
- **THEN** 该插件 SHALL 保持未激活
- **AND** SHALL 给出缺失依赖诊断
- **AND** 无依赖关系的插件 SHALL 继续激活

### Requirement: 贡献所有权与回收

每项运行时贡献 SHALL 同时归属于插件实例与 activation scope。系统 SHALL 在禁用、卸载或作用域结束时确定性回收这些贡献。

#### Scenario: 工作区关闭

- **GIVEN** 插件在工作区、会话和运行作用域注册了贡献
- **WHEN** 工作区关闭
- **THEN** 系统 SHALL 按运行、会话、工作区的逆序回收贡献
- **AND** SHALL NOT 回收同一插件的进程级安全贡献

#### Scenario: 激活中途失败

- **GIVEN** 插件已成功注册若干贡献
- **WHEN** 后续激活步骤抛出错误
- **THEN** 系统 SHALL 按逆序撤销本次激活事务的全部贡献
- **AND** 插件 SHALL 保持未激活
- **AND** 其他插件的贡献 SHALL 不受影响

### Requirement: 工具展示语义归属插件并随事件封存

manifest 的 tool 声明 SHALL 是带本地化 title、icon 与 presentation mode 的 descriptor，不得只是要求
app 认识的字符串。插件 SHALL 为复杂输入/输出注册 owned presentation materializer；tool call/result
写入会话前 SHALL 封存通用 `uiPresentation`，app 与 shared 平台包 SHALL NOT 维护 tool-name 文案表。

#### Scenario: 插件卸载后显示历史工具调用

- **GIVEN** 某插件工具调用与结果已写入会话，事件中封存 descriptor 或 surface fallback
- **WHEN** 插件以后 disabled 或卸载
- **THEN** app SHALL 从事件快照显示当时的名称与闭合 fallback
- **AND** SHALL NOT 通过 tool id 查询 app、core、host 或 `@topos/ui` 的静态映射

#### Scenario: 新工具只增加插件文件

- **GIVEN** 插件 manifest 新增一个 tool display descriptor 并注册匹配执行器/materializer
- **WHEN** host 激活插件并执行该工具
- **THEN** 进行中状态 SHALL 从 catalog descriptor 取得展示元数据
- **AND** 历史 transcript SHALL 从已记录 uiPresentation 取得展示数据
- **AND** 平台保护集合 SHALL 保持逐字节不变

### Requirement: 公共 API 包边界

manifest/wire、Node activation、共享 runtime 与浏览器 UI bridge SHALL 位于 design §3.1 指定的独立
公共包中。app SHALL NOT 依赖 Node activation API，core SHALL NOT 依赖具体插件或 plugin runtime。

#### Scenario: surface bundle 误引 app 私有模块

- **GIVEN** 插件 surface import 了 app 私有 store 或组件
- **WHEN** 包边界门禁运行
- **THEN** 构建 SHALL 失败

### Requirement: 共享目录投影必须静态对账

插件 MAY 在 catalog descriptor 中声明通用 `projectionTarget`，并在激活时注册同 id 的 catalog
贡献。平台 SHALL 只聚合 active/degraded 且静态声明、运行注册和投影目标三者一致的提供方；同一目标
MAY 有多个提供方。平台 SHALL NOT 保存某个官方插件 id 或 owner-owned catalog id。

#### Scenario: 多个插件向同一平台目标提供只读目录

- **GIVEN** 两个活动插件各自在 manifest 声明不同 catalog id，但声明相同 `projectionTarget`
- **AND** 两个插件都注册与各自声明 id 一致的 catalog 贡献
- **WHEN** 平台读取该投影目标
- **THEN** 平台 SHALL 按插件 id 与 catalog id 的确定顺序聚合两份结果
- **AND** 未声明 target、注册 id 不匹配或插件未激活的贡献 SHALL NOT 被调用
- **AND** 诊断 SHALL 指向允许使用的 `@topos/plugin-ui-api`

### Requirement: manifest 次版本兼容

只有 `annotations` 与 `extensions.metadata` SHALL 作为语义惰性开放区允许未知键被保留并忽略。
其他位置的未知字段无论 minor 高低 SHALL 标记 incompatible 并阻止入口执行。

#### Scenario: 开放区未知 metadata

- **GIVEN** 插件 manifest 在 `annotations` 中包含宿主不认识的键
- **WHEN** 宿主解析 manifest
- **THEN** 宿主 SHALL 保留该键但不赋予任何运行语义
- **AND** 插件 MAY 在其他字段兼容时继续激活

#### Scenario: declares 下出现未知贡献

- **GIVEN** 插件协议主版本受支持但 minor 更高
- **AND** manifest 的 `declares` 含宿主不认识的贡献种类
- **WHEN** 宿主解析 manifest
- **THEN** 插件 SHALL 标记为 incompatible
- **AND** 宿主 SHALL NOT 执行插件入口

#### Scenario: 顶层出现未知字段

- **GIVEN** 插件 manifest 顶层包含宿主不认识的字段
- **WHEN** 宿主解析 manifest
- **THEN** 插件 SHALL 标记为 incompatible
- **AND** 宿主 SHALL NOT 把它猜测为注解或忽略
