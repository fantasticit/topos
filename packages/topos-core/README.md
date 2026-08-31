# @topos/core

Topos 的通用 agent 运行时：协议、日志、存储、作用域、模型调用、工具执行与插件安装机制。本包领域无关，不依赖任何官方插件，也不维护官方插件名单。

两个组合根是 [CLI](../topos-cli/README.md) 与 [桌面宿主](../topos-host)。本包的 `composition/` 提供它们共用的装配 API，不是第三个宿主。官方插件由 [builtin catalog](../topos-builtin-plugins/README.md) 聚合；插件的运行策略、管理控制、诊断与界面归插件自己。

设计依据：[核心地基](../../openspec/changes/topos-core-foundation/design.md)、[运行循环](../../openspec/changes/topos-agent-loop/design.md)、[插件纵向切片](../../openspec/changes/topos-plugin-vertical-slice/design.md)。历史设计说明原因；当前公开接口以 [package.json](./package.json) 的 `exports` 与源码类型为准。

## 公开入口

| 入口                          | 职责                                          |
| ----------------------------- | --------------------------------------------- |
| `@topos/core`                 | Node 运行时、上下文装配、agent 与插件安装 API |
| `@topos/core/protocol`        | 浏览器安全的双向帧、事件、编解码与版本协商    |
| `@topos/core/extension`       | 插件贡献接口、扩展类型与注册机制              |
| `@topos/core/observability`   | 日志统计与可观测性接口                        |
| `@topos/core/plugin-commands` | 插件斜杠命令的通用解析                        |
| `@topos/core/tool-guard`      | 工具边界守卫                                  |
| `@topos/core/deploy`          | Node 部署事实与环境适配                       |
| `@topos/core/health`          | 后台健康判据                                  |
| `@topos/core/rate-limit`      | 模型限流协调                                  |
| `@topos/core/package.json`    | 公开包元数据                                  |

消费者应使用公开入口，不依赖内部文件路径。`protocol` 不引入 Node 内置模块、`Buffer` 或模型 SDK；不要把这条浏览器安全承诺外推到整个运行时入口。

运行时使用 `openai` SDK，并可选依赖 Windows ACL 启动器；“没有 agent 编排框架”不等于“没有运行时依赖”。SDK 只负责模型请求与流式传输，不接管 Topos 的循环、工具调度或审批。具体依赖与 Node 下限见包清单。

## 核心与插件的边界

核心提供机制，不具体化插件业务：

| 核心保留                             | 能力实现归属                                                                                                                         |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| 会话日志、投影守卫、模型请求来源校验 | [记忆](../topos-plugin-memory)、[上下文管理](../topos-plugin-context)                                                                |
| 通用事件与作用域服务安装器           | [工作项](../topos-plugin-work)、[子代理](../topos-plugin-subagent)、[团队](../topos-plugin-team)、[工作流](../topos-plugin-workflow) |
| 资产协议、提示词目录、工具扩展       | [技能](../topos-plugin-skill)、[知识库](../topos-plugin-wiki)                                                                        |
| 对象存储、预览接缝、审批机制         | [产物与资料库](../topos-plugin-artifact)                                                                                             |
| 模型传输与模型配置协议               | [图像理解](../topos-plugin-image-understanding)、[图像生成](../topos-plugin-image-generation)                                        |
| 通用控制、生命周期、诊断贡献         | [定时任务](../topos-plugin-automation)、[MCP](../topos-plugin-mcp)、[应用主题](../topos-plugin-app-theme)                            |

兼容协议中仍保留既有的插件事件形状，不代表核心拥有其业务实现。新增插件不应向核心增加工具名、能力名、配置命名空间或执行顺序闭表。App 的 slot 与界面服务属于独立的 [UI Extension SDK](../topos-ui-extension/README.md)，React 不进入核心。

## 四层上下文与资源生命周期

```text
process   存储提供方、主机端口、模型传输
  └─ workspace   文件边界、事件存储、提示词来源
       └─ session   日志、不可变 cwd、会话标识
            └─ run   中止信号、工具登记册、审批与模型调用
```

上下文装配 API：

```ts
import {
  beginRun,
  createProcessContext,
  openSessionContext,
  openWorkspaceContext,
} from '@topos/core';

const processContext = createProcessContext({ home });
const workspace = await openWorkspaceContext(processContext, { userId, workspaceId });
const session = openSessionContext(workspace, { sessionId });
const run = beginRun(session, { runId });
```

这里的 `home` 与各标识由调用方提供；模型传输、沙箱配置与应答通道也由组合根选择。需要换存储时注入 `StorageProvider`，不在消费者里另建本地存储。

插件资源由 `createKernelPluginScopeManager(registrar)` 安装：

- `open(context)` 递归安装所需上层作用域，复用同一上下文的实例。
- 服务声明自己的 scope、key 与 dependencies；解析仅允许显式依赖，引用只向同层或上层。
- `release(context)` 等待后代与当前层资源逆序释放；重复释放幂等，正在关闭的资源仍受管理。
- `revokePlugin(owner)` 回收该 owner 的资源；组合根同时处理注册贡献与依赖闭包的停用。
- `interrupt(context, reason)` 是中断通知，不等于销毁作用域；`dispose()` 等待所有受管资源释放。

会话级后台资源可以跨运行保留。结束一轮不能顺带释放持久会话；关闭会话时，插件自己的 disposer 负责取消并等待后台任务。同步摘除注册表与异步释放已创建资源是两件事，宿主必须完成两者。

## 插件安装契约

`KernelPluginDefinition<KernelPluginRegistry>` 包含 `manifest` 与 `activate(registry)`。官方与动态插件使用同一接口，owner 是完整的 `package.json.name`；能力短 id 不是加载身份。

统一注册面接收工具、专家来源、提示词目录、模型可见事件、运行拦截器、斜杠命令，以及 capability、control、CLI、process lifecycle、scoped service、runtime context、diagnostic、事件呈现与重放投影。接口见 [kernel-plugins.ts](./src/composition/kernel-plugins.ts) 与 [plugin-contributions.ts](./src/composition/plugin-contributions.ts)。

安装器绑定 owner，拒绝冲突，激活失败原子回滚。使用批量安装器时，失败隔离会处理声明的能力依赖；已经加载的 owner 不应被动态加载路径再次激活。

几条需要区分的规则：

- **注册不是运行。** 工具等收集面贡献必须由组合根安装进实际运行；runtime context 经通用 installer 合并成 `AgentConfig`。
- **关闭能力不是卸载。** 宿主按有效能力状态过滤模型工具、提示词、命令、运行贡献与 UI；管理控制和作用域基础设施可以保留。历史事件仍需可重放，自主后台业务必须再次检查启用状态。
- **撤销不仅是删数组。** owner 的注册、监听器与已创建的作用域资源都必须释放；一个失败不能阻止其他资源清理。
- **拦截阶段与来源无关。** `preparation` 先于 `extension`，缺省是后者；阶段内按 order/id 排序。官方与动态插件的 order 都不得低于 100，不保留官方业务顺序常量表。
- **提示词另有顺序约束。** 插件节使用 owner 净化前缀，order 在 `[50, 89]`，不能覆盖核心安全节；它与运行拦截器不是同一张顺序表。

动态加载前需要授信与内容摘要校验。插件与宿主处于同一进程、同一 realm；注册器是归属、校验和撤销接口，**不是恶意代码隔离沙箱**。ESM 也不能真正卸载；涉及常驻生命周期的热安装可能要求重启，不能把撤销句柄解释成卸载了模块代码。

## 协议与事件

协议 v1 已冻结：主版本不同拒绝，次版本不同接受；未知事件和请求保留逃生舱，消费者降级呈现，不推断未知载荷。线上兼容规则由 [protocol](./src/protocol/index.ts) 与其测试约束。

- 传输只搬字节。同一套帧可经 stdio、WebSocket 等通道传递。
- 两个方向分别分配递增 `seq`；`resume({ fromSeq })` 补差量，补不了要区分 `gap` 与 `ahead`。
- 先校验版本再解析载荷；解码返回结果而不是抛出异常。
- `message.end` 显式结束文本段；不能靠下一个工具或下一段文本推断收尾。
- 工具事件按 `callId` 关联。`tool.progress` 只是进度，结局由 `tool.finished` 给出；`ToolContext.callId` 绑定本次调用。
- 只有 `run.finished.status === 'ok'` 表示成功。`max_turns`、`truncated` 与 `unknown_stop` 不能并入成功。

三个事件域各有职责：会话事件是持久事实；agent 事件是运行中的拦截点；能力事件作用于能力接缝。会话事实不可用瀑布拦截，不能让“已经记录”与“实际发生”分离。

## 会话日志与模型请求

**模型可见即已记录。** 进入模型请求的内容必须能从日志重建，插件也没有旁路。

投影不能凭空拼接包裹文字；提示词装配结果、注入内容与压缩摘要都先落成事件。压缩声明替换范围，fork 复制种子事件而不是依赖父会话指针。模型请求装配器重新读取日志并验证来源；出身戳与防伪登记表不作为包外工厂公开。

缓存依赖稳定前缀。动态内容追加到历史尾部；确需热重载或裁剪时显式 rebase，而不是悄悄改写前缀。缓存命中量与稳定段遥测用于发现失效。

会话统计只保留通用指标。插件通过 `PluginDiagnostic.statistics(records)` 提供自身投影，结果放在 `SessionStats.plugins[owner][metric]`，核心不判断某个插件工具是否被调用。

## 存储与路径边界

| 接口         | 语义                                                             |
| ------------ | ---------------------------------------------------------------- |
| `EventStore` | 只追加、分片、按序读取；仅允许末片最后一行残缺，其余损坏显式报错 |
| `BlobStore`  | 内容寻址、不可变；定位符不透明，消费者不得拼成文件路径           |
| `DocStore`   | 可变的具名文档，原子替换；并发写入的部署约束由调用方保证         |

运行索引建在 `DocStore` 上，不是第四个存储面。`ProcessContext.runIndex` 关联 run 与用户、工作区、会话；查不到与条目损坏必须区分。

持久化存储与模型可见的 `WorkspaceFs` 是两个接口，不能混用。工作区安全边界是 `WorkspaceScope.root`，不是整棵用户数据目录；会话 cwd 不可变。路径先按文件系统语义解析，再做词法规范化，软链不能靠字符串归一化绕过。路径检查不能消除 TOCTOU，实际进程限制仍依赖沙箱。

数据根的通用路径由 [scope/home.ts](./src/scope/home.ts) 计算，来自外部的标识需经过安全路径段校验。技能、资料库、记忆、团队等目录布局由相应插件说明；核心 README 不另维护它们的目录树。

## 主机接缝与沙箱

进程级基础服务声明的唯一列表在 [composition/seams.ts](./src/composition/seams.ts)：

`store.docs`、`store.blobs`、`path.resolver`、`prompt.fs`、`exec.sandbox`、`preview.seam`、`tools.workspaceFs`、`exec.runner`、`exec.searchRunner`、`model.transport`。

插件 scoped service 不属于这张基础服务表；其 token、实现与业务契约归拥有它的插件。`approval` 是 agent 配置，不是另一条已注册基础接缝。

沙箱只包装受限命令，不替调用方启动进程。无后端时 fail-closed；显式不受限模式不调用受限接缝。功能探针与执行结果报告实际后端及 `full | partial`，不能把后端“存在”当作限制“生效”。

- `workspace-write` 放行工作区与明确的临时区；额外可写根必须显式声明并通过路径校验。
- Windows ACL 后端报告 `partial`：既有组授权与硬链接等限制不能伪装成绝对边界。
- 文件效果限制不等于读取隔离、出网限制或资源配额。
- stderr 是带内证据，不能认证输出者；启动器故障与命令自身失败必须分开归因。
- `exec.runner` 与 `exec.searchRunner` 是两个接缝：命令执行穿沙箱，受工作区边界约束的只读检索不穿沙箱化 shell。

完整取舍与平台限制见 [沙箱设计](../../openspec/changes/topos-sandbox/design.md)。

## 提示词、模型与工具执行

提示词正文保存在包内 [prompts](./prompts)，源码只负责发现、条件、插值、排序和归因。缺少变量、未知标志或节冲突明确报错；装配结果写入日志。热重载需要显式配置监听，未启用时不依赖文件监听事件。

模型传输由组合根注入；`createOpenAITransport` 需要明确的端点与凭证。SDK 内置重试关闭，由 Topos 按结构化错误分类、单类预算与总尝试预算协调。上下文超限时修改请求再尝试，不盲目重发；鉴权失败、不可用沙箱和不可识别的致命错误不自动重试。错误文本先脱敏，结构化 code/category 保留。

端点遗漏用量字段时，归一层补零并记录 `filled`，不能把“未提供”当作“实际为零”。`fillUsage` 用于预先声明已知缺项、抑制相应提醒，不是开启补零的开关；给错类型或非法值仍拒绝。输入量与缓存命中量的口径需要明确，不能重复计费。

内置基础工具负责文件、检索与命令执行；`Skill`、产物、记忆及其他能力工具由插件注册。工具业务失败返回结构化结果与模型可读说明，不靠异常掩盖原因。输出超阈统一存入对象库，正文保留截断标记和取回定位符。

`Write` 覆盖已有文件要求先读，`Edit` 要求精确匹配并区分零匹配、多匹配；登记册限于本次运行。`Glob/Grep` 的“没有匹配”不是执行故障。工具管线把结果落日志后再决定是否终止运行：模型可改正的入参问题、实际执行失败、从未能启动执行是三种不同结局。

并行调用按各自调用标识审批，执行使用批准时的参数快照；拒绝一项不能丢弃其他已完成结果。权限审批保留 allowed-once/rejected/cancelled/unavailable 四态及原因；提问未得到答复不等于允许不可逆操作。每次运行由终态闭锁保证只发出一个终态。

预览仍是核心接缝，但没有默认格式提供方。宿主按需注入，缺少匹配提供方时返回降级信息。发布、快照、版本链、保留策略与产物命令不在核心实现。

## 源码导航

| 目录                                                                                     | 职责                                 |
| ---------------------------------------------------------------------------------------- | ------------------------------------ |
| [protocol](./src/protocol)                                                               | 双向帧与兼容解码                     |
| [registry](./src/registry)                                                               | 基础服务与三域事件                   |
| [composition](./src/composition)                                                         | 上下文装配、插件注册与资源安装器     |
| [plugin](./src/plugin) / [extension](./src/extension)                                    | 插件发现、清单、授信加载与公开扩展面 |
| [scope](./src/scope) / [store](./src/store)                                              | 路径边界与持久化                     |
| [session](./src/session)                                                                 | 日志、重放、投影与模型请求来源校验   |
| [prompt](./src/prompt) / [expert](./src/expert)                                          | 基础提示词与专家资产协议             |
| [model](./src/model)                                                                     | 传输、流式、错误分类、用量与限流     |
| [tools](./src/tools) / [loop](./src/loop) / [security](./src/security)                   | 基础工具、运行循环、审批与提问       |
| [exec](./src/exec) / [node](./src/node)                                                  | 沙箱机制与 Node 适配                 |
| [preview](./src/preview) / [observability](./src/observability) / [health](./src/health) | 通用预览、统计与健康                 |

## 开发与验证

```sh
pnpm -F @topos/core test
pnpm -F @topos/core test:coverage
pnpm -F @topos/core typecheck
pnpm -F @topos/core lint
pnpm -F @topos/core build
```

真实端点冒烟需要显式开关与指定配置来源，不能将未联网的默认测试解释为端点验证：

```sh
TOPOS_SMOKE=1 TOPOS_SMOKE_ENV_FILE=/path/to/.env pnpm -F @topos/core test
```

测试位于 [test](./test)，包含公开入口、无 Node 协议依赖、接缝具体化边界、会话重放、插件事务/撤销与并发生命周期等门禁。新增能力按 Red → Green → Refactor → Wire 验证，不能只注册而没有真实消费者。
