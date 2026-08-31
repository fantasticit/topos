# Topos

一个**通用 agent 运行时**。名字取自希腊语 τόπος（场所），亦即 Grothendieck 的拓扑斯——一个自带内蕴逻辑的独立世界。

它**领域无关**：不含、也不得含任何宿主业务的概念。

运行时能力以插件提供：一个插件包拥有自己的实现、配置、控制接口、生命周期、命令与界面。
App 通过公开插槽承载插件界面；增加已有协议能表达的能力，不需要在 core、host、App、CLI 各改一份业务代码。

文档入口：[快速开始](#快速开始) · [架构](#架构) · [写一个插件](#写一个插件) · [开发与验证](#开发)

**这条承诺守在哪、不守在哪，说清楚**——下表跳闸用例扫的是**运行时那一半**，共**六个面、
七份用例**（内置提示词节那一面被两份用例各扫一遍）：

| 扫什么                                        | 用例                                                                             |
| --------------------------------------------- | -------------------------------------------------------------------------------- |
| `@topos/core` 内置提示词节                    | `test/prompt/builtin-sections.test.ts`、`test/composition/prompt-audits.test.ts` |
| `@topos/core` 内置专家                        | `test/composition/builtin-assets.test.ts`                                        |
| `@topos/plugin-skill` 内置技能                | `test/builtin-skills.test.ts`                                                    |
| `@topos/plugin-wiki` 提示词节与缺省 SCHEMA.md | `test/domain-neutral.test.ts`                                                    |
| `@topos/plugin-genui` 内置提示词节            | `test/domain-neutral.test.ts`                                                    |
| `@topos/cli` 整棵源码树                       | `test/package/layer-boundaries.test.ts` 的「领域无关」一节                       |

命中禁词表即红。**`@topos/host` 不在这张表上**——那是今天的实情，不是设计。

**每一份都硬绑在自己那个包的目录常量上，一份跨包扫描的都没有**（vitest 按包跑、测试
import 走 `@/` 别名）。因此给一个包加内置资产时，「加进现有用例」物理上做不到：
**新立一份，禁词表从既有那几份逐条搬来，不要自己发明。**

**`@topos/experts` 明确不在此列。** 那个包装的是照抄进来的第三方专家与技能资产，里面
有大量演示文稿领域的正文（`ppt` / `slide` / 幻灯 一类的词命中近八百个文件，其中一个整包
就叫 `ppt-implement`）。它是**素材**，不是运行时的一部分：装它的宿主自己决定要不要装。
拿 `ls packages/topos-experts/assets` 来反驳上面那句话是找错了地方，但拿它来反驳
「core 领域无关」同样不成立——两者是两个包。

---

## 它和别的 agent 框架不一样在哪

一句话：**它把「这次到底发生了什么」当成第一等的事**。

具体是四条不变量，每一条都有机检守着：

| 不变量                   | 含义                                                                 | 不这么做会怎样                                         |
| ------------------------ | -------------------------------------------------------------------- | ------------------------------------------------------ |
| **模型可见即已记录**     | 凡是进入模型请求的字节，都必须能从会话日志重建；**投影不得凭空拼接** | 事后问「那次到底发给模型什么」，只能重跑一遍猜         |
| **接缝只在组合根具体化** | 十个能力接缝由宿主装配，`@topos/core` 自己一个都不 `new`             | 配置项变成摆设：换个实现却发现有人在别处硬编了一个     |
| **缺席是明确的降级**     | 能力块关掉、提供方不接，结果是一句说得清的话，不是一片正常的空白     | 用户以为功能坏了，而真正的原因是他自己关掉的一个开关   |
| **Wire 未完成不算完成**  | 有实现、有用例、有导出，但全仓零调用者 = 没做完                      | 这个仓为此栽过八次以上，每次现象都是"看起来正常的空白" |

**代价也写在这里**：这些不变量让每一次改动更贵。如果你要的是"十分钟跑起来一个 agent"，模型厂商自带的 harness 更合适。Topos 的场景是**要对这套东西的行为负责的人**——需要审计链、需要说得清失败归因、需要按块裁剪能力面。

---

## 快速开始

需要 Node ≥ 22 与 pnpm。

```bash
pnpm install
pnpm -r build   # bin/topos.mjs 直接 import dist/，不构建就跑不起来

# 首次：配置向导（用户名、数据根、工作区、模型端点）
node packages/topos-cli/bin/topos.mjs init
```

### `topos` 这个词怎么敲得出来

**从仓库里装是敲不出来的**：`pnpm install` 不会把 `topos` 放进根 `node_modules/.bin`
（那是 `@topos/cli` 自己 `package.json` 的 `bin`，工作区不往上提）。下面所有写成
`topos xxx` 的地方，实际要敲的是这两条之一：

```bash
node packages/topos-cli/bin/topos.mjs xxx     # 仓库根下直接跑，最短的一条
pnpm --filter @topos/cli exec topos xxx       # 走包自己的 bin，与发布后的形态一致
```

命令行的主要入口：

```
topos                    进入持续会话：一句一轮，后一轮看得见前一轮
topos run [任务]         一次性跑一个任务
topos doctor             自检：端点连通性、沙箱后端与强制完整性、技能发现
topos replay <sessionId> 从会话日志重建并渲染一次运行
topos report <runId>     把一次运行的现场打包成归档（已脱敏）
topos ws list|use|new    工作区
topos skill list|add|remove
topos expert list|show
topos artifact list|show|get
```

桌面端是 Tauri 薄壳 + sidecar 进程，领域 API 一律走 sidecar（见 `packages/topos-desktop`）。

---

## 架构

### 多个包，两个组合根

`@topos/core` 定义协议与基础接缝，自己不具体化这些实现。CLI 与桌面 host 是两个组合根，
负责提供存储、执行器、模型传输、配置和生命周期等 Adapter；插件拥有具体能力的策略与实现。

仓库 `packages/` 下有 24 个包：十五个插件，加九个运行时、宿主、共享库或资产包。

| 包                                                          | 职责与阅读入口                                     |
| ----------------------------------------------------------- | -------------------------------------------------- |
| [core](packages/topos-core/README.md)                       | 协议、存储、作用域、执行循环、插件注册与基础接缝   |
| [cli](packages/topos-cli/README.md)                         | 命令行组合根；提供 IO 和运行 Adapter，消费插件命令 |
| [host](packages/topos-host)                                 | 桌面组合根；提供进程、控制与运行 Adapter           |
| [app](packages/topos-app/README.md)                         | 通用界面宿主；固定恢复入口和插件插槽               |
| [desktop](packages/topos-desktop/README.md)                 | Tauri 薄壳与 sidecar 发行装配                      |
| [builtin-plugins](packages/topos-builtin-plugins/README.md) | 官方 Node/UI 聚合目录；不拥有业务实现              |
| [ui-extension](packages/topos-ui-extension/README.md)       | 浏览器安全的注册、挂载、服务与呈现协议             |
| [doctor](packages/topos-doctor)                             | 接收调用方 ProcessContext 的共享诊断库，不是宿主   |
| [experts](packages/topos-experts)                           | 预制专家、团队与第三方技能资产，不是运行时         |

```mermaid
graph TD
  CLI["@topos/cli<br/>命令 IO · 运行 Adapter"] --> CORE["@topos/core<br/>协议 · 基础接缝 · 通用插件安装器"]
  HOST["@topos/host<br/>常驻进程 · 控制 Adapter"] --> CORE
  CLI --> CATALOG["@topos/builtin-plugins<br/>唯一官方聚合目录"]
  HOST --> CATALOG
  APP["@topos/app<br/>通用 UI 宿主"] --> CATALOG
  APP --> SDK["@topos/ui-extension<br/>十三 slot · 模块协议 · 呈现清单"]
  CATALOG --> PLUGINS["十五个官方插件<br/>各自拥有完整纵向能力"]
  PLUGINS --> CORE
  PLUGINS --> SDK
  CLI --> DOCTOR["@topos/doctor<br/>共享诊断库，不是组合根"]
  HOST --> DOCTOR
  APP --> DOCTOR
  DESK["topos-desktop<br/>Tauri 薄壳"] -.sidecar.-> HOST
  APP -.webview.-> DESK
```

十五个官方插件是 work、subagent、team、workflow、memory、context、artifact、skill、
app-theme、image-understanding、image-generation、mcp、wiki、automation、genui。
每包声明能力元数据、运行贡献、管理控制与适用的 CLI/UI；宿主不维护逐插件能力闭表。
`@topos/builtin-plugins` 只聚合、不具体化接缝，因此不是第三个组合根。

[生成式界面插件](packages/topos-plugin-genui/README.md)将模型给出的 JSON 描述呈现为表单、
本地测验和数据视图：回答内走通用 `markdown.fence`，工具结果与会话侧栏由插件自己的插槽承载。
本地操作不请求模型；用户显式提交后，以只读模式向原会话发送动作与字段值。
提交使用 host 的通用 `submitToSession` 端口，工作区身份一直保留到排队和执行；切换工作区或遇到同名会话时不会借用当前选择。该通用契约修复与 App/SDK 的围栏扩展均不包含 GenUI 专属宿主分支。
它是参考 dsh-genui 思路的独立实现，不包含上游完整 ECharts、3D 或成就系统。

横向依赖保持单向：

- `{subagent, team, workflow, context, memory} → work`：工作项存储与执行服务由 work 拥有；
- `team → subagent`：团队复用协作 broker，并贡献成员解析，不形成反向依赖；
- `workflow → subagent`：流程复用指派键。

包依赖不等于运行期开关依赖。能力依赖以插件声明的 `requires` 为准；
memory 在工作执行服务缺席时仍保留基础读写。作用域服务依赖另外显式声明，引用只许同层或向上。

**两个组合根可以提供不同 Adapter，但不应再分别实现插件算法。**
桌面管理界面由 UI slot 承载，CLI 的命令 IO 与常驻桌面进程各有生命周期；
新能力不应靠向 core、host、CLI、App 同时添加领域分支来实现。

### 四层作用域

生命周期挂在作用域上，**引用只许向上**。

下面是产品的数据归属层级。插件服务的实际生命周期键是 `process → workspace → session → run`，
用户身份与配置由进程上下文承载；不要额外注册一个协议未定义的 `user` 服务层。

```mermaid
graph LR
  U["用户<br/><small>凭据 · 全局记忆 · 插件授信账本</small>"]
  W["工作区<br/><small>文件 · 技能 · 专家 · 团队 · 流程</small>"]
  S["会话<br/><small>事件日志 · 召唤状态 · 转录</small>"]
  R["运行<br/><small>一次 agent 循环 · 工具调用 · 用量</small>"]

  U --> W --> S --> R
  R -. 只许向上引用 .-> S
```

### 十个能力接缝

唯一真相在 `packages/topos-core/src/composition/seams.ts`。**改这里之前先去核对**——不是所有看起来像接缝的东西都是接缝。

| 键                  | 干什么                       | 备注                               |
| ------------------- | ---------------------------- | ---------------------------------- |
| `store.docs`        | 可变的具名小文档，原子写     |                                    |
| `store.blobs`       | 内容寻址存储                 |                                    |
| `path.resolver`     | 路径解析                     |                                    |
| `prompt.fs`         | 提示词文件系统               |                                    |
| `exec.sandbox`      | 沙箱策略 → argv 包装         |                                    |
| `preview.seam`      | 产物预览提供方               | **缺省一个都不接**，样板见下       |
| `tools.workspaceFs` | 工具面看到的文件系统         |                                    |
| `exec.runner`       | 子进程（**穿沙箱**）         | 与下面那个是**两个接缝，不是一个** |
| `exec.searchRunner` | 检索用子进程（**不穿沙箱**） |                                    |
| `model.transport`   | 模型端点传输层（流式优先）   |                                    |

**`approval` / `memory` / `spill` / `subagent` 不是接缝**——`approval` 是 `AgentConfig` 上的配置字段，其余三个是插件自己配置口袋里的键。把它们当接缝会导致"换个实现就行"这种错误判断。

**`preview.seam` 是提供方可缺席的接缝样板**：定义在 core、提供方由宿主传、缺省一个都不接、不接时明确降级。完整功能纵切则参考下文插件注册协议与定时任务实现，两者不是同一层抽象。

### 一次运行

```mermaid
sequenceDiagram
  participant U as 用户
  participant H as 组合根<br/>(cli / host)
  participant A as createAgent
  participant L as agent 循环
  participant M as model.transport
  participant E as 会话日志<br/>(append-only)

  U->>H: 提交一句话
  H->>H: 装配：接缝 + 能力块 + 提示词节 + 工具面
  Note over H: 这一轮的工具表在此刻定死<br/>中途改配置影响的是下一轮
  H->>A: AgentConfig
  A->>E: system.prompt（整份正文）
  loop 每一步
    A->>L: 一步
    L->>M: 请求（含系统提示词 + 工具描述）
    M-->>L: 流式回应
    L->>E: 事件（模型可见的一律记下）
    opt 工具调用
      L->>L: 经 exec.sandbox 包 argv → exec.runner
      L->>E: 工具结果
    end
  end
  A->>E: run.finished
  E-->>U: 投影（转录 / 回放 / 归因）
```

### 三个事件域 · 三个存储面

```mermaid
graph TB
  subgraph events["三个事件域"]
    SE["会话事件<br/><small>持久事实</small>"]
    AE["agent 事件<br/><small>瀑布式拦截点</small>"]
    CE["能力事件<br/><small>能力块自己的</small>"]
  end
  subgraph stores["三个存储面"]
    ES["EventStore<br/><small>只追加</small>"]
    BS["BlobStore<br/><small>内容寻址</small>"]
    DS["DocStore<br/><small>可变具名小文档 · 原子写</small>"]
  end
  SE --> ES
  CE --> DS
  SE -. 大块正文 .-> BS
```

**协议 v1 已冻结**：主版本拒收、次版本照收、未知事件走逃生舱。加东西只准抬次版本。

---

## 写一个插件

从 [create-topos-plugin 开发技能](packages/topos-plugin-skill/assets/skills/create-topos-plugin/SKILL.md)
及其[可执行最小模板](packages/topos-plugin-skill/assets/skills/create-topos-plugin/assets/template)开始。
模板同时提供工具、控制方法和实际调用控制面的 App 页面；下方只声明能力的示例不是完整业务插件。

| 场景                     | 应修改的位置                                                      | 不应增加的接线                              |
| ------------------------ | ----------------------------------------------------------------- | ------------------------------------------- |
| 为已有插件增加功能       | 该插件的声明、实现、UI、测试与发布资源                            | core/host/App/CLI 的插件名分支              |
| 新增随仓官方插件         | 新插件包及 builtin-plugins 的依赖、Node/UI 聚合；测试验证目录一致 | 组合根能力闭表、App 路由闭表、桌面包名清单  |
| 独立分发动态插件         | 自己的包、运行依赖与浏览器产物，用户目录发现并按摘要授信          | 官方聚合目录；当前不支持动态顶层 CLI        |
| 现有协议确实无法表达能力 | 在 OpenSpec change 中说明通用缺口，再扩展协议和通用消费路径       | 为单个插件增加私有 RPC、AppState 字段或旁路 |

官方静态插件与用户动态插件使用同一个 `KernelPluginDefinition` / `activate(registry)`
注册契约。区别在于发现与授信，不是两套能力模型。插件的 canonical owner 是
`package.json.name`；能力短名、CLI 命令名不能替代加载身份。

### 一、插件拥有完整纵向能力

一个插件可以在同一注册面提供以下贡献，按需要选择，不要求每项都实现：

| 能力面                           | 注册入口 / 协议                                                                                          | 归属与生命周期                                                      |
| -------------------------------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| 工具、专家、提示词、事件与拦截器 | `addToolExtension`、`addExpertSource`、`addPromptDirectory`、`addModelVisibleEvent`、`addRunInterceptor` | 统一按 owner 登记，冲突拒绝、失败回滚                               |
| 每次运行的配置与扩展             | `addRuntimeContext`                                                                                      | 接收通用运行事实，返回工具、agent extension、配置与提示词标志等补丁 |
| 能力与模型槽                     | `addCapability`                                                                                          | 启用规则、依赖、模型槽与呈现元数据归插件                            |
| 管理控制与只读目录               | `addControlMethod`                                                                                       | 方法使用完整 owner 前缀；可声明通用 catalog 组                      |
| CLI 与斜杠命令                   | `addCliCommand`、`addSlashCommand`                                                                       | 参数解析、帮助和行为归插件；顶层 CLI 目前仅装静态官方目录           |
| 生命周期与跨插件服务             | `addProcessLifecycle`、`addScopedService`                                                                | process/workspace/session/run 分层安装并逆序 await 释放             |
| 诊断与统计                       | `addDiagnostic`                                                                                          | 按 owner 汇集，不在宿主识别插件事件或工具名                         |
| CLI 事件呈现与历史投影           | `addEventPresentation`、`addExtensionReplayPayload`                                                      | 呈现失败降级，不损坏核心事件流                                      |
| App 功能与纯数据呈现             | `UiModule`、`PluginPresentationManifest`                                                                 | 浏览器入口独立；固定 slot 与 owner 级撤销                           |

工作项执行体仍由 `@topos/plugin-work` 定义，不塞回 core。插件通过显式依赖的作用域服务
取得工作项存储和执行体注册口；实现、注册和测试都归插件，不要求宿主另开专项入口。
正常 run 结束只释放当前运行；跨轮后台作业留在 session，session 关闭才取消并等待清理。
用户中止是独立的作用域通知，不等同关闭整层资源。

UI 使用浏览器安全的 [@topos/ui-extension](packages/topos-ui-extension/README.md)。十三个 slot 覆盖 Markdown 围栏、会话行/工具/尾部/侧栏、
面板 tab/action/route、导航、输入区 plus/action、引用来源和设置节。
插件通过 `mount(container, input, context)` 挂载，不读取 App 私有状态。
可选 `@topos/ui-extension/react` 提供 React 根生命周期 Adapter，默认 SDK 仍与框架无关。
使用 Antd 的插件通过可选 `./antd` 入口显式接收 `context.services.appearance`，在独立根内
同步主题、字号与外观订阅。新动态 bundle 通过公开共享协议复用宿主的 React、ReactDOM 和
Antd 导出，但独立根不继承 App 私有 Context；共享公共库不等于共享应用状态。

实现与设计的入口：

- [完整纵向设计与发行裁决](openspec/changes/topos-plugin-vertical-slice/design.md)；
- [定时任务 Node 注册实例](packages/topos-plugin-automation/src/node/builtin-plugin.ts)与 [UI 实例](packages/topos-plugin-automation/src/ui/index.tsx)；
- [工作项作用域服务与执行体](packages/topos-plugin-work/src/builtin-plugin.ts)；
- [生成式界面与通用围栏设计](openspec/changes/topos-plugin-genui/design.md)；
- [浏览器模块协议](packages/topos-ui-extension/src/module.ts)与 [十三 slot 类型](packages/topos-ui-extension/src/types.ts)。

### 二、发行与授信

官方包由 `@topos/builtin-plugins` 唯一聚合；宿主源码不得直接引用具体官方插件。
十五包也都提供可独立加载的 `toposKernel` 与 `dist/plugin-entry.js`。
动态 UI 发行入口为 `dist/ui/bundle.js`，内联插件实现与非共享依赖，同包样式由模块 `styles`
声明。公共框架经 `@topos/ui-extension/shared-runtime` 的 ABI、精确版本与导出校验后复用宿主
实例；构建拒绝内联 React/ReactDOM/Antd、内部子路径和悬空外部 import，不依赖浏览器猜测裸模块路径。
静态官方 UI 仍通过 `./ui` ESM 入口进入 App 构建，不会逐份下载动态 bundle。
所有官方模块（包括定时任务）直接导出 `owner`、`activateUi`，目录仅聚合模块，不包装某个插件。

用户插件放在 `<home>/plugins/<单层目录>/`；目录名与包名是两件事，包名可以带 scope。
例如 `plugins/weather/package.json` 可以声明 `@you/plugin-weather`，但不要再套一层
`plugins/@you/plugin-weather/`，发现器只扫描单层目录。

`package.json` 的最小声明示例：

```json
{
  "name": "@you/plugin-weather",
  "version": "1.0.0",
  "toposKernel": {
    "entry": "dist/plugin-entry.js",
    "registers": {
      "tools": [],
      "experts": [],
      "prompts": [],
      "events": [],
      "interceptors": [],
      "commands": [],
      "ui": [],
      "capabilities": ["weather"]
    }
  }
}
```

对应 Node 入口：

```js
export function activate(registry) {
  registry.addCapability({
    id: 'weather',
    label: '天气查询',
    description: '按位置查询天气。',
    requires: [],
  });
}
```

新增工具、控制、运行服务或 UI 时，扩充同一插件的声明与实现；不要在宿主复制业务分支。
动态顶层 CLI 本轮不加载，避免帮助与参数解析先触发磁盘发现或授信；动态插件仍可贡献斜杠命令。

通用呈现也由插件自带：CLI 使用结构化 `help` 声明命令、选项和说明，默认最多 78 显示列，更窄终端自动折行；布尔环境开关与参数配置分组展示，连带关闭影响从能力依赖图推导。诊断的 `collect` 返回原始事实及可选 `presentation: {label, summary, detail?}`，App/CLI 按名称排序并消费受限呈现：自然换行折成空格，坏详情不丢弃有效摘要；呈现缺失或无效时显示可定位插件的兜底信息，不输出原始 JSON。纯统计贡献无需 `collect`。

工具、执行者与事件图标可通过 `presentation.icons` 提供 `<owner>:<localId>` 命名的有界 SVG path 数据，由 App 通用渲染，不必扩展宿主图标名单。视框固定为 24×24、颜色继承主题；不接受 SVG 标记、外链或函数。旧图标 token 兼容，未知 token 留痕并单独回退，不连带丢失合法色调。图标与呈现同批注册、按 owner 撤销。

授信摘要覆盖核心全部注册栏位。宿主测试验证开放集合、归属与行为，不把当前插件数量或工具名单作为协议；官方声明与发行产物的一致性由聚合目录验证，允许只贡献提示词而不带工具的插件。

加载顺序是：发现包清单 → 计算内容摘要 → 查询授信 → 必要时确认 → import →
owner-bound activate。内容变化必须重新批准。拒绝或无人可确认时不加载；
运行中批准带 process 生命周期、scoped service 或 runtime context 的插件会整包延期并要求
重启，同批依赖也一并延期。延期期间再次更换内容，须先重启再审核新摘要。

能力关闭停止运行贡献与对应 UI，但保留管理服务；正式撤权或卸载才回收全部受管资源。
后台业务必须每次检查能力是否启用。桌面使用持久化能力偏好，CLI 保留插件声明的环境变量
配置，不读取桌面的私有偏好文件。

必须明确的限制：

1. **Node 插件与 core 同进程、同权限，不受工具沙箱隔离；UI 与 App 同 realm。**
   它们可以执行任意代码。注册契约、slot 和 owner 检查不是恶意代码安全沙箱。
2. `registers` 用于展示与注册对账，不能限制同进程代码的实际行为。批准针对具体内容摘要，
   不是永久信任包名。撤销能清理已登记资源，但不能撤销已经执行的 ESM 顶层代码。
3. 所有贡献由注册器绑定 owner；注册失败原子回滚，撤销按 owner 清理，其他插件继续工作。
   不能让插件自报别人的 owner，也不能默默覆盖同名贡献。
   隔离针对有明确边界的受管操作，不承诺任意后续代码都不会影响运行。提示词目录已增加独立边界：
   同 owner 的任一目录解析、校验或装配失败，会原子剔除该 owner 本轮全部目录提示词，
   健康插件继续；`PLUGIN_PROMPT_ISOLATED` 告警进入会话日志并通知界面。它不撤销该插件的工具或生命周期。
   核心、宿主提示词及覆盖规则仍严格失败，不能静默丢弃安全约束；最终模型正文仍完整记入 `system.prompt`。
4. 提示词仍受来源、净化后的 owner 前缀、允许序号和标志规则检查。
   拦截器按 `phase: 'preparation' | 'extension'`（默认 extension）再按 order/id 排序；
   **所有插件 order 都须 ≥100**，已授信外部插件也能声明 preparation。
   静态 builtin provenance 只用于同 owner、同实现身份的引用计数，不再授予低序号例外。
5. 新动态 UI 要求宿主提供相同 ABI、精确公共库版本和所需导出；不满足时报告该插件的加载失败，
   不回退到第二套框架，也不影响其他插件。旧自包含 bundle 不要求重建，仍走既有加载协议。
   共享协议不是通用依赖注入或 App 私有 API；独立根继续通过外观服务同步主题。

### 三、写提示词节之前，先读这条判据

系统提示词与工具描述**每一轮都发**。把话写进提示词不是免费的：

> **系统提示词里只留「模型不知道就会做错事」的策略。目录的描述与正文按需检索；如果完全撤掉目录会同时撤掉发现入口，可以常驻一份有硬上限的名称索引。凡是「这个工具怎么调」归工具描述，不在提示词里重复一遍。**

实测过的反面教材：`@topos/plugin-app-theme` 与图像那两个包曾各自贡献一节提示词，逐句都是自家工具描述的同义复述——**写两遍就付两遍钱**。那几节现已整个撤掉，`plugin-image-understanding` 与 `plugin-image-generation` 各配一条用例钉住（两个包各自的 `test/no-prompt-section.test.ts`）。

技能与专家的完整目录从提示词里撤出、改为按需检索时，每轮的量曾从 34,232 字符降到 21,705（系统提示词本身 17,669 → 5,073）。后续实测发现，仅给技能数量不足以触发模型查询，因此技能提示恢复了有上限的名称索引，描述与正文仍然按需加载。**撤目录之前必须先补发现口子**——目录一撤而模型没有别的路发现它，那不是省钱，是把功能删了。

---

## 开发

```bash
pnpm -r --no-bail typecheck
pnpm -r --no-bail run test
pnpm lint
```

插件发行不能只以类型检查或开发服务器成功为依据。先构建，再分别运行 Node 发行与真实 App UI 装载测试：

```bash
pnpm build
pnpm --filter @topos/builtin-plugins test
pnpm --filter @topos/app exec vitest run test/plugin-bundle-installation.test.ts
pnpm --filter @topos/plugin-skill exec vitest run test/ui/create-plugin-guide.test.ts
pnpm test:coverage
```

目录测试不替代插件自身的业务测试；UI 打包器 fixture 也不替代真实 UI 产物装载。更完整的开发与验收步骤见上方插件技能。

**门禁**（husky + lint-staged，提交前跑）：

- 文件命名 kebab-case（React 组件 PascalCase 例外）
- 单文件有效代码行数 ≤ 500（`max-lines` 强制），函数有圈复杂度与行数上限
- 测试统一 Vitest，放 `test/` 子目录**镜像 `src/`**，import 用 `@/` 别名
- 测行为不测表现层：**禁止断言文案与 CSS 颜色**（`topos/no-presentation-assertion` 机检）
- 业务代码禁占位域名邮箱（`topos/no-placeholder-domain` + `check:no-placeholder`）
- 组件样式禁未经主题判断的颜色字面量

**两条不是机检、但同样是规矩的**：

- **变异检验是标准动作**——改坏一处实现 → 跑用例 → 记录红了几条 → 逐字节还原。杀不死要如实说，且正确反应是**把断言挪到有区分力的那一层**，不是放宽它。
- **固定墙钟 sleep 不算等待**——测试里 `setTimeout` 只许当轮询 tick 或刻意制造交错。

设计决策的唯一载体是 `openspec/changes/topos-*`（`proposal.md` / `design.md` / `tasks.md` / `specs/*/spec.md`）。改动碰到某条既有裁决时，去对应 change 里读它当初为什么那么定。

---

## 已知欠账

**如实列在这里，因为它们会影响你对这个项目的判断：**

- **缺少普通分支 push / PR 触发的质量 CI。** 当前只有
  [桌面发行流水线](.github/workflows/desktop-release.yml)，在版本 tag 或手工触发时运行，
  其中确实执行 lint、typecheck 与 test；它不等于每个 PR 都有远端门禁。
  日常提交和推送仍依赖本地钩子，AI 不得绕过；不能用一次本地通过替代未运行的 PR CI。
- **随仓分发第三方可执行内容。** `@topos/experts` 里有 245 个可执行源文件（`.py` / `.js` / `.sh` / `.cs`；再算上 3 个 `.ps1` 是 248），技能正文会指示模型去跑它们，管得住的只有那一次运行的沙箱档。随附的 192 个字体现已**每个字族都配着它自己的 OFL 许可证**——原先有 24 个无证的，已全部删除（删前查证过没有任何正文或脚本点名引用它们）。细节见 `openspec/changes/topos-expert-market/`。
- **`read-only` 挡不住出网。** 三档沙箱一律不限网（网络管控是独立接缝，今天没有实现）。`read-only` 的真实语义是「能读全盘、能出网、不能写盘」；`danger-full-access` 一层都不包。
- **技能与专家的作用域是清单作用域，不是文件系统作用域。** 「自带技能跟着主人走」管的是模型看得见的清单，而盘上那些字节任何一次会话都 `Read` / `Bash` 得到。
- 其余口子逐条记在各 `openspec/changes/topos-*/tasks.md` 的「已知口子」小节里。
