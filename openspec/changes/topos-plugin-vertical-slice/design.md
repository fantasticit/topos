# 设计：一个插件拥有一条完整纵向切片

## 一、总裁决：加深现有 Plugin Module

现有 `KernelPluginRegistry` 是唯一插件 Seam。本轮扩展它，不另建 `ToposPluginDefinition`
平行体系。一个插件的 Interface 由包清单、`activate(registry)`、贡献的作用域与错误/降级语义
共同组成。插件的 Implementation 可以拆成多个入口，但归属、冲突、撤销和诊断由统一安装器负责。

统一注册面包含八类贡献：

1. runtime：工具、agent extension、提示词目录、提示词上下文、拦截器、模型可见事件、专家；
2. capability：id、依赖、缺省状态、模型槽、配置 schema；
3. control：带插件命名空间的 RPC；
4. cli：内置插件的顶层命令、帮助与执行；
5. lifecycle：process/workspace/session/run 四层 activate/dispose；
6. diagnostic：health、doctor、诊断导出区块；
7. scoped service：插件发布、其他插件消费的作用域服务；
8. ui/presentation：App slot 与纯数据呈现清单。

每项贡献都由 `forPlugin(pluginId)` 绑定归属，插件不得自报 owner。注册失败原子回滚；冲突
fail closed；`disposePlugin` 必须摘除该 owner 的全部进程级与收集面贡献，不能影响其他插件。

## 二、单一发行目录

新增 `@topos/builtin-plugins`。它只聚合官方插件 Module，不具体化任何 Seam，因此不是第三个
组合根。它按目标导出浏览器安全、Node、CLI 与 UI 目录；插件 descriptor 只有一份。

host、CLI 与 App 只依赖 catalog 和通用安装器。新增官方插件允许修改插件包、catalog 与
lockfile，不允许修改四个通用宿主的领域分支。用户插件继续由 `<home>/plugins` 动态发现，
无需 catalog。

## 三、组合根与 Adapter

组合根只回答“这个宿主用哪个 Adapter”，不回答“这个插件如何工作”。通用宿主 facts/ports
包括 ProcessContext、工作区/会话/运行 facts、模型绑定解析、时钟、事件出口、审批、运行发起、
后台健康、进程锁与 IO。

- host Adapter 提供常驻生命周期、控制面、UI bridge、后台健康和无人值守运行发起；
- CLI Adapter 提供一次性作用域、命令 IO、daemon 健康，但不启动常驻 worker；
- 测试 fake 是第二个真实 Adapter，用来验证 Seam，而不是 mock 某个具体插件实现。

插件不得接触 `ToposHost`、CLI 内部 dispatch 或 App store。需要插件专有语义时，Interface
归插件包；需要宿主事实时，经通用 port 传入。

## 四、四层生命周期

生命周期与既有作用域一致：用户/进程 → 工作区 → 会话 → 运行，引用只许向上。每层安装
返回幂等 disposer，关闭时逆序撤销。automation 的循环、app-theme 的 watcher 属 process；
MCP 连接与 memory repository 属 workspace；team/subagent 派生关系属 session；context
压缩与工具面属 run。

运行中批准一个需要 process lifecycle 的插件不当场安装，返回 `restartRequired`；ESM 无法
真正卸载的事实保持公开。纯收集面贡献可在下一次作用域创建时生效。

## 五、控制面、CLI 与诊断

RPC 方法必须是 `<pluginId>.<method>`，重复或越权前缀启动时拒绝。`control.ts` 只保留核心方法
与 generic registry dispatch。插件错误使用结构化 `PluginControlError`，由 host 统一翻译
JSON-RPC code。

内置插件可以贡献顶层 CLI 命令：parse、usage、execute 都归插件，CLI 保留 core 命令优先级
和一个通用 `plugin-cli` 分派。第三方插件顶层 CLI 本轮不开放，因为当前 `runCli` 在打开
ProcessContext 前同步解析 argv；改变它会让 `--help` 与参数错误先读盘、甚至弹授信。第三方
插件仍可贡献斜杠命令。

health、doctor 与诊断归 `DiagnosticRegistry`，automation、skill 等不得再向宿主诊断文件写
领域分支。

## 六、插件间服务

新增按作用域解析的 `ScopedServiceRegistry`。它不属于 core 的十个能力接缝：token 由拥有
该概念的插件定义。work 发布工作项存储/执行体注册；subagent、team、workflow、memory 消费。
依赖解析按 descriptor 拓扑排序，缺失依赖明确停用，不静默降级。

## 七、App UI Extension Interface

React 不进入 core。新增浏览器安全的 `@topos/ui-extension`，插件 UI 与 App 同时依赖它。
动态 UI 使用 framework-neutral `mount(container, signal, context): disposer`，避免第二份 React
和 app→plugin→app 环；官方静态 UI 可在内部使用 React，但对 App 暴露相同 mount Interface。

App 拥有以下十个座位，插件只能入座，不能增加座位：

| slot | kind | scope |
|---|---|---|
| `transcript.row` | keyed(event type) | session |
| `transcript.tool` | keyed(tool name) | session |
| `transcript.turnTail` | list | session |
| `panes.tab` | list | root |
| `panes.route` | keyed(namespaced route) | root |
| `nav.item` | list | root |
| `composer.plus` | list | session-maybe |
| `composer.action` | list | session-maybe |
| `mention.source` | keyed(kind) | session-maybe |
| `settings.section` | list | root |

list 按 order→owner→id 稳定排序；keyed 冲突拒绝，不采取后装覆盖。所有 id/route 必须
`plugin:<pluginId>:...`。一次 UI activate 原子化，单插件失败不影响其余；卸载按 owner 撤销。

`transcript.row` 只能返回受限的 insert/upsert/remove 操作，不能直接改 TranscriptState；
未知事件或坏 renderer 降级到 L0 `PresentationCard`。composer 只得到 insert/send/openRoute
能力代理，不拿编辑器；其他 slot 同样只拿最小只读上下文。

插件资源仍与 App 同 realm、同权限。registry 是 Interface，不是安全边界；授信与内容摘要
仍是唯一加载闸。

## 八、纯数据呈现清单

工具、assignee 与 process kind 不是 React 座位，归插件自己的
`PluginPresentationManifest`：

```ts
interface PluginPresentationManifest {
  tools: Record<string, ToolPresentation>;
  assignees: Record<string, AssigneePresentation>;
  processKinds: Record<string, ProcessPresentation>;
}
```

工具包含 label、tone、icon、markdown/plain 输出和有限 `SummarySpec`。复杂摘要应由生产端
写进事件，不通过 RPC 传函数。App 只保留 core 工具 manifest 与 unknown/MCP 算法兜底。
每个插件用 parity test 保证“实际工具集合 == 自己的 manifest keys”。

## 九、十四个插件的归属

| 插件 | 主要纵向贡献 |
|---|---|
| work | runtime、工作项 scoped services/executors、RPC、work rows、assignee/tool manifest |
| subagent | runtime、session lifecycle、专家 tab/plus/mention、subagent rows/process |
| team | runtime、session/workspace lifecycle、团队 RPC、团队 UI、member rows/process |
| workflow | runtime、CLI list/show、workflow process manifest |
| memory | runtime、模型槽、workspace lifecycle、RPC、settings |
| context | prompt/interceptor/run lifecycle、usage RPC、context rows |
| artifact | runtime、CLI、library RPC、artifact rows/turnTail |
| skill | runtime、CLI、install/RPC/doctor、技能 tab/plus/mention |
| app-theme | runtime、process watcher、RPC、主题 settings |
| image-understanding | runtime、模型槽、tool manifest |
| image-generation | runtime、模型槽、L0 image 与可选 tool renderer |
| mcp | workspace/run lifecycle、RPC、CLI、MCP tab、动态工具 manifest |
| wiki | runtime、slash command、tool manifest |
| automation | runtime、RPC、CLI、process lifecycle、health/diagnostic、nav/route |

App 的插件管理恢复入口、核心设置、工作区/资料库导航、附件与 `file` mention 属 owner
`topos.app` 的内建贡献，走同一 registry，但不依赖插件系统才能出现。

## 十、迁移波次

1. W0：registries、installer、catalog、UI SDK、fixture vertical-slice；
2. W1：automation 完整参考迁移，先通过 deletion test；
3. W2：context、wiki、image-understanding、image-generation 并行；
4. W3：artifact、skill、MCP、app-theme、memory 并行；
5. W4：work 发布 scoped services；
6. W5：subagent 与 workflow 并行，team 等 subagent 稳定后迁；
7. W6：统一删除 host/CLI/App 旧表与特接，运行全仓门禁。

## 十一、架构门禁

- core `src/**` 永远禁止 import 官方插件；
- host/CLI `src/**` 禁止直接 import 官方插件，且不得出现具体 plugin id/config key/model slot；
- `control.ts` 禁插件 `*_METHODS` 展开；能力列表不得再是静态 `CAPABILITY_BLOCKS`；
- prompt/tool/flag/config 装配不得逐插件列举；
- App 通用层不得出现官方 plugin id、工具名、assignee、事件或 automation route；
- 删除任一插件及 catalog 项后四个通用包通过构建和测试；
- 禁用/卸载后 RPC、CLI、lifecycle、diagnostic、UI 与进程级注册全部退出；
- L1 缺失或坏掉时 L0 仍可见；单插件错误不拖垮宿主。

