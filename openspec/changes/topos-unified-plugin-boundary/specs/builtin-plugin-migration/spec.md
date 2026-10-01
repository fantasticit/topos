# 既有插件迁移规范

## ADDED Requirements

### Requirement: 全量迁移

以下 17 个既有插件 SHALL 全部迁移到统一插件协议，且 SHALL 不保留依赖 core、host、app、cli、
desktop 手工装配的运行路径：

`work`、`subagent`、`team`、`workflow`、`memory`、`context`、`artifact`、`skill`、`app-theme`、`image-understanding`、`image-generation`、`mcp`、`wiki`、`automation`、`assistant-channels`、`desktop-pet`、`external-agent`。

#### Scenario: 迁移完成判定

- **GIVEN** 全仓构建与测试
- **WHEN** 架构边界门禁扫描 core、host、app、cli 与 desktop 的源码、测试、gallery/story、fixture、
  构建脚本、Vitest alias、类型声明与 package metadata
- **THEN** SHALL 找不到对上述具体插件包的 import
- **AND** SHALL 找不到上述插件 id 的控制流分支或静态清单
- **AND** 每个插件 SHALL 有自己的 manifest、activation 入口和生命周期测试
- **AND** 该插件在 migration ledger 中的每个旧引用点 SHALL 有目标原语、行为用例和删除证据
- **AND** app/core/host 构建产物 SHALL 不含该插件的静态领域字节或 UI/runtime 实现

#### Scenario: 插件行为等价

- **GIVEN** 任一既有插件迁移前的行为基线
- **WHEN** 该插件通过统一协议激活
- **THEN** 它原有的工具、提示词、事件、配置、模型绑定、界面和后台行为 SHALL 保持等价
- **AND** 任一刻意取消的行为 SHALL 在本 change 中明确列为破坏性变更

#### Scenario: Skill 页面迁入隔离 surface

- **GIVEN** `@topos/plugin-skill` 已通过真实发行 catalog 激活
- **WHEN** 用户从「插件 → 技能」或「管理技能」进入技能目录
- **THEN** App SHALL 只按 manifest 声明挂载该插件的 route surface
- **AND** 搜索、来源筛选、详情、安装、删除与加入新任务 SHALL 与 S-SKILL-01 保持行为等价
- **AND** App SHALL NOT 包含 Skill control 方法、列表 DTO、页面 reducer、组件或样式实现
- **AND** Host SHALL NOT 包含 Skill 专用页面协议或目录失效信封
- **AND** 停用、断连、加载失败与 surface 崩溃 SHALL 使用 S-APP-01/S-APP-02 的通用降级
- **AND** 亮色、暗色、390px 窄窗、长名称、键盘焦点与减少动态效果 SHALL 符合以下事前基线

![S-SKILL-01 亮色迁移基线](../../assets/ux-skill-surface-parity-v1-light.png)

![S-SKILL-01 暗色迁移基线](../../assets/ux-skill-surface-parity-v1-dark.png)

### Requirement: 按依赖顺序迁移

迁移 SHALL 先建立 work 拥有的扩展槽，再迁移依赖它的 subagent、team、workflow 与 context；其余插件 MAY 在基础槽稳定后并行迁移。

#### Scenario: 插件间领域类型

- **GIVEN** team 或 workflow 需要 subagent 提供的能力
- **WHEN** 迁移实现该交互
- **THEN** 领域类型与适配逻辑 SHALL 位于相关插件公共入口或拥有者插件的 extension slot
- **AND** SHALL NOT 上移到 core 或 host

### Requirement: 提供方统一

现有六个 connector providers（canva、feishu、github、netease-mail、notion、tencent-meeting）与两个
assistant channel providers（wecom、weixin）SHALL 迁移到与 17 个插件相同的 manifest、发现、依赖、
权限、activation 和回收协议。

`@topos/connector-feishu` SHALL 同时拥有现存 Feishu MCP connector 与消息 channel provider 贡献；
host `connectors/feishu-*` 的认证、消息接收、队列与投递实现 SHALL 物理迁入该 manifest-bearing 包，
host SHALL NOT 为它保留具名 wrapper、队列或控制分支。

#### Scenario: 提供方激活

- **GIVEN** 一个现有连接器提供方
- **WHEN** 它迁移后由宿主发现
- **THEN** 它 SHALL 经统一 registrar 注册连接器贡献
- **AND** SHALL NOT 依赖 `toposKernel` 或 host 专用 wrapper registry

#### Scenario: 插件创建技能不再生成旧协议

- **GIVEN** 用户调用随 `@topos/plugin-skill` 分发的 `create-topos-plugin` 技能
- **WHEN** 技能生成一个新插件
- **THEN** 产物 SHALL 使用 `toposPlugin` 与统一 activation 协议
- **AND** 指引 SHALL NOT 要求修改 core、host、app、cli 或 desktop 的插件清单

### Requirement: 删除双轨实现

全部迁移完成后，系统 SHALL 删除旧 capability block、旧 kernel provider、静态 host wiring、静态 app surface 与迁移适配层。生产构建 SHALL 只有一条插件发现和激活路径。

#### Scenario: 旧字段残留

- **GIVEN** 全仓源码与产物
- **WHEN** 门禁扫描旧 manifest 字段、旧 registry 和旧静态表
- **THEN** 扫描 SHALL 失败于任何可执行残留
- **AND** 只允许迁移说明、历史设计记录和专门验证删除的测试提及旧名

### Requirement: 真实分发验证

CLI、macOS 桌面包与 Windows 桌面包 SHALL 包含各自部署策略选择的插件 manifest、运行入口与界面资源，并在启动时从生成目录发现它们。

最终产品 SHALL 物理区分 platform artifact root 与唯一 `plugin-catalog` payload root。所有
manifest-bearing 插件及其私有代码/资产只可位于 catalog root；app assets、host/CLI chunks、platform
node_modules、d.ts/source map、desktop 壳与 sidecar staging SHALL NOT 含插件实现。

#### Scenario: 资源漏包

- **GIVEN** 某个 bundled 插件的运行入口或界面资源未进入产物
- **WHEN** 执行打包校验
- **THEN** 构建 SHALL 失败
- **AND** 诊断 SHALL 指明插件 id、缺失资源和目标平台

#### Scenario: bundler 把插件吸入 host chunk

- **GIVEN** 某 manifest-bearing 插件同时存在于 plugin-catalog root 与 host bundle/platform node_modules
- **WHEN** 最终产品物理边界校验运行
- **THEN** 构建 SHALL 失败并报告重复字节所在 platform artifact
- **AND** “catalog 数据”标签 SHALL NOT 豁免精确 catalog root 以外的任何路径

#### Scenario: 夹具证明零侵入

- **GIVEN** 一个不在仓库具体插件清单中的测试夹具
- **WHEN** 它被加入打包目录输入
- **THEN** CLI 或桌面目标 SHALL 能按其声明发现和激活它
- **AND** core、host、app、cli、desktop 源码 SHALL 保持未修改

### Requirement: 全部 core 插件领域所有权迁回插件

全部 manifest-bearing 插件的冻结 v1 事件 SHALL 保持事件名与 wire bytes 兼容，但其领域 codec、
TypeScript 类型、闭合枚举、路径字段与投影实现 SHALL 由所属插件拥有，core 只保留通用信封、开放
extension key 与未知事件降级。迁移台账至少 SHALL 覆盖 work/subagent/team/context、
`memory.injected`、`artifact.*`、MCP requirement/configuration、skill/team/image-generation kind，以及
scope/home 中 memory/work/skills/workflows/teams/library 的目录字段。

迁移后新产生的冻结事件 SHALL 继续保持 event value bytes 不变；model/UI 自描述信息 SHALL 作为取得
store seq 后追加的通用 materialization receipt 持久化，不能内联进冻结 payload。receipt 缺失时运行
SHALL pending/fail-closed，不得退回 core 事件名 switch。

#### Scenario: 插件存在时重放旧会话

- **GIVEN** 历史日志包含冻结的 work 或 subagent 事件
- **AND** 对应插件已激活并注册 legacy codec
- **WHEN** 系统重放会话
- **THEN** 产生的领域状态与迁移前 SHALL 行为等价
- **AND** core SHALL NOT 包含该事件的领域分支

#### Scenario: 非事件领域成员迁出 core

- **GIVEN** core 中存在只属于 MCP、skill、team、image-generation 或某插件目录布局的闭合成员
- **WHEN** 该插件完成迁移
- **THEN** 对应类型、常量、解析与路径语义 SHALL 位于所属插件或其公开插件 API
- **AND** core SHALL 只保留身份无关的开放 extension key 与通用 path/doc/blob seam

#### Scenario: 插件缺席时重放旧会话

- **GIVEN** 历史日志包含某插件的冻结事件但该插件未安装
- **WHEN** core 重放会话
- **THEN** 原始事件 SHALL 经未知事件逃生舱保留
- **AND** app SHALL 使用通用降级呈现而不是丢弃事实

该 UI 降级 SHALL NOT 用于模型上下文；每个 core 不认识的旧插件事件必须先由 compat entry 追加完整
`operation | none` 物化判定，任一事件未物化且 compat 缺失时会话 SHALL fail-closed。core SHALL NOT
继续保存官方事件名清单来猜哪些旧事件曾经模型可见。

### Requirement: 平台包测试与 gallery 不得反向侵入

平台五包 SHALL NOT 在测试、gallery、story、fixture、构建 alias 或类型声明中 import、枚举或复制官方
插件。平台设施测试 SHALL 使用位于平台五包之外、id 无业务语义的 synthetic fixture；官方插件契约
与具体 gallery SHALL 位于插件包或独立架构验收包。

#### Scenario: app gallery 引用官方插件页面

- **GIVEN** app gallery 或 Vitest alias 直接引用 wiki、team、desktop-pet 或其他官方插件模块
- **WHEN** 整包所有权门禁运行
- **THEN** 门禁 SHALL 失败
- **AND** 该 gallery/test SHALL 迁回插件包或改为仓外 synthetic 容器夹具
