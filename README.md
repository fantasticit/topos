# Topos

一个**领域无关的通用 agent 运行时**。名字取自希腊语 τόπος（场所），亦即 Grothendieck 的拓扑斯——一个自带内蕴逻辑的独立世界。

平台本身不含、也不得含任何宿主业务或具体插件的概念；一切具体能力——工作项、子代理、记忆、技能、网页访问、消息通道、外部工具连接器——都以插件的形式按发行清单装配。仓库里同时有两个宿主：命令行 `@topos/cli` 与桌面端（Tauri 薄壳 + `@topos/host` sidecar）。

---

## 它和别的 agent 框架不一样在哪

一句话：**它把「这次到底发生了什么」当成第一等的事**。具体是四条不变量：

| 不变量                   | 含义                                                                 | 不这么做会怎样                                       |
| ------------------------ | -------------------------------------------------------------------- | ---------------------------------------------------- |
| **模型可见即已记录**     | 凡是进入模型请求的字节，都必须能从会话日志重建；**投影不得凭空拼接** | 事后问「那次到底发给模型什么」，只能重跑一遍猜       |
| **接缝只在组合根具体化** | 十个能力接缝由宿主装配，`@topos/core` 自己一个都不 `new`             | 配置项变成摆设：换个实现却发现有人在别处硬编了一个   |
| **缺席是明确的降级**     | 插件关掉、可选依赖缺席、提供方不接，结果是一句说得清的话             | 用户以为功能坏了，而真正的原因是他自己关掉的一个开关 |
| **Wire 未完成不算完成**  | 有实现、有用例、有导出，但从真实入口零调用者 = 没做完                | 现象永远是「看起来正常的空白」，而不是一个报错       |

**代价也写在这里**：这些不变量让每一次改动更贵。如果你要的是"十分钟跑起来一个 agent"，模型厂商自带的 harness 更合适。Topos 的场景是**要对这套东西的行为负责的人**——需要审计链、需要说得清失败归因、需要按插件裁剪能力面。

---

## 快速开始

需要 Node ≥ 22 与 pnpm 10（根 `package.json` 的 `engines` 与 `packageManager`）。

```bash
pnpm install
pnpm build        # = pnpm -r run build；bin/topos.mjs 直接 import dist/，不构建就跑不起来

# 首次：配置向导（用户名、数据根、工作区、模型端点），需要交互终端
node packages/topos-cli/bin/topos.mjs init
```

`pnpm install` 不会把 `topos` 放进根 `node_modules/.bin`，下文写成 `topos xxx` 的地方，在仓库里实际敲的是
`node packages/topos-cli/bin/topos.mjs xxx`。

### 让命令行加载随仓插件

命令行只会自动读取本地插件目录 `<数据根>/plugins/`。随仓插件（工作项、技能、产物、网页访问……）要先按
`cli` 发行 profile 生成插件目录，再用环境变量指给它：

```bash
pnpm plugin:catalog --profile cli --output /tmp/topos-cli-catalog
TOPOS_PLUGIN_CATALOG_ROOT=/tmp/topos-cli-catalog node packages/topos-cli/bin/topos.mjs
```

不设这个变量时，平台命令照常可用，但模型手里只有平台自带的工具，下表里的插件命令也不存在。

### 命令行

平台命令（`packages/topos-cli/src/commands/args.ts`）：

```
topos                         进入持续会话：一句一轮，后一轮看得见前一轮（需要终端）
topos run [任务]              一次性跑一个任务（--json、--max-turns、--session、-p <文件> 等）
topos init                    配置向导
topos doctor                  自检：端点连通性、沙箱后端与强制完整性、各插件自检项
topos replay <sessionId>      从会话日志重建并渲染一次运行
topos report <runId>          把一次运行的现场打包成归档（已脱敏）
topos ws list|use|new         工作区
topos expert list|show        预制专家
topos daemon start|status|stop|uninstall   长活宿主进程
```

插件命令（由插件在 manifest 的 `declares.cliCommands` 中声明，对应插件激活后才出现，`topos --help` 末尾列出）：

| 命令                  | 提供方                     |
| --------------------- | -------------------------- |
| `artifact`、`library` | `@topos/plugin-artifact`   |
| `skill`               | `@topos/plugin-skill`      |
| `workflow`            | `@topos/plugin-workflow`   |
| `mcp`                 | `@topos/plugin-mcp`        |
| `automation`          | `@topos/plugin-automation` |

常用环境变量：`TOPOS_HOME`（数据根，缺省 `~/.topos`，也可由 `~/.topos/home.json` 引导）、`TOPOS_WORKSPACE`、
`TOPOS_MODEL_BASE_URL` / `TOPOS_MODEL_API_KEY` / `TOPOS_MODEL`、`TOPOS_SANDBOX_MODE`（缺省
`danger-full-access`）、`TOPOS_PLUGIN_CATALOG_ROOT`。完整说明见 [`packages/topos-cli/README.md`](packages/topos-cli/README.md)。

### 桌面端

桌面端是 Tauri 2 薄壳 + 系统 WebView + Node sidecar（`@topos/host`），领域 API 一律走 sidecar；界面是
`@topos/app`。开发、打包与平台差异见 [`packages/topos-desktop/README.md`](packages/topos-desktop/README.md)；打安装包走
`desktop-packaging` 技能（`.agents/skills/desktop-packaging/`）。

---

## 仓库结构

`packages/` 下的包分为以下几类（完整列表以 `pnpm-workspace.yaml` 与各包 `package.json` 为准）。

| 类别         | 包                                                                                                                              | 说明                                                                           |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| 运行时核心   | [`@topos/core`](packages/topos-core)                                                                                            | 协议、地基与运行时。**自己不 `new` 任何接缝实现**                              |
| 组合根       | [`@topos/cli`](packages/topos-cli)、`@topos/host`                                                                               | 唯一把接缝具体化的地方：命令行宿主、桌面 sidecar（组合根、控制面与多会话通道） |
| 插件基础设施 | `@topos/plugin-contract`、`@topos/plugin-runtime`、`@topos/plugin-node-api`、`@topos/plugin-ui-api`、`@topos/plugin-acceptance` | 清单契约、发现与激活事务、Node 侧注册面、界面桥、跨插件边界验收门禁            |
| 共享库       | `@topos/doctor`、`@topos/document-render`、`@topos/model-catalog`                                                               | 环境自检、文档渲染、模型资料库；都不具体化任何接缝                             |
| 界面与桌面壳 | `@topos/app`、`@topos/ui`、[`topos-desktop`](packages/topos-desktop)                                                            | React 界面（跑在 WebView 里）、共用组件与样式、Tauri 薄壳                      |
| 资产包       | `@topos/experts`、[`@topos/skills`](packages/topos-skills)                                                                      | 随仓分发的第三方专家与技能资产，**是素材，不是运行时**                         |
| 插件         | `packages/topos-plugin-*`、`packages/topos-assistant-channel-*`、`packages/topos-connector-*`                                   | 每个插件包都有自己的 README，见下节                                            |

仓库根的其它目录：`distribution/`（发行清单、品牌与许可证）、`openspec/changes/`（设计裁决）、`control/`（Sumi
纳管的规则、评审准则与检查）、`e2e/`（BDD 场景）、`eval/`（评测）、`tools/`（开发门禁脚本）、`vendor/` 与 `third/`（第三方依赖）。

### 插件一览

哪些插件随哪个宿主预装，只看发行清单 [`distribution/topos-plugin-bundles.json`](distribution/topos-plugin-bundles.json)
（`cli` 与 `desktop` 两个 profile）；启用判定只有一处：`@topos/plugin-runtime` 的 `resolvePluginEnablement`。

**运行时基础**

- [`plugin-work`](packages/topos-plugin-work) 工作项树——清单、后台作业、跨会话任务是同一个机制，也是下面几块的账本
- [`plugin-subagent`](packages/topos-plugin-subagent) 子代理 · [`plugin-team`](packages/topos-plugin-team) 专家团协作 · [`plugin-workflow`](packages/topos-plugin-workflow) 流程模板
- [`plugin-context`](packages/topos-plugin-context) 上下文管理（溢出、压缩、临近提醒） · [`plugin-memory`](packages/topos-plugin-memory) 记忆
- [`plugin-artifact`](packages/topos-plugin-artifact) 产物与资料库 · [`plugin-skill`](packages/topos-plugin-skill) 技能 · [`plugin-trajectory`](packages/topos-plugin-trajectory) 运行轨迹

**模型能力与信息获取**

- [`plugin-image-understanding`](packages/topos-plugin-image-understanding) 图像理解 · [`plugin-image-generation`](packages/topos-plugin-image-generation) 图像生成 · [`plugin-document-render`](packages/topos-plugin-document-render) 文档逐页渲染
- [`plugin-web`](packages/topos-plugin-web) 网页搜索与抓取 · [`plugin-wiki`](packages/topos-plugin-wiki) 知识库 · [`plugin-mcp`](packages/topos-plugin-mcp) 外部工具（MCP）集成
- [`plugin-automation`](packages/topos-plugin-automation) 定时任务

**本机能力（桌面端）**

- [`plugin-local-engines`](packages/topos-plugin-local-engines) 本机编程助手 · [`plugin-local-inference`](packages/topos-plugin-local-inference) 本机模型服务管理
- [`plugin-terminal`](packages/topos-plugin-terminal) 工作区命令终端 · [`plugin-ssh`](packages/topos-plugin-ssh) SSH 配置 · [`plugin-development`](packages/topos-plugin-development) 开发工作台 · [`plugin-code-intelligence`](packages/topos-plugin-code-intelligence) 代码智能
- [`plugin-browser-automation`](packages/topos-plugin-browser-automation) 浏览器自动化 · [`plugin-voice-input`](packages/topos-plugin-voice-input) 语音输入 · [`plugin-calendar`](packages/topos-plugin-calendar) 日历
- [`plugin-companions`](packages/topos-plugin-companions) 伙伴 · [`plugin-history-import`](packages/topos-plugin-history-import) 历史导入 · [`plugin-app-theme`](packages/topos-plugin-app-theme) 应用主题

**消息通道**（运行时 [`plugin-assistant-channels`](packages/topos-plugin-assistant-channels)，各通道向它的扩展槽注册）

- [钉钉](packages/topos-assistant-channel-dingtalk) · [Discord](packages/topos-assistant-channel-discord) · [Slack](packages/topos-assistant-channel-slack) · [Telegram](packages/topos-assistant-channel-telegram) · [企业微信](packages/topos-assistant-channel-wecom) · [微信](packages/topos-assistant-channel-weixin) · [WeLink](packages/topos-assistant-channel-welink)

**外部工具连接器**（向 `plugin-mcp` 的扩展槽注册）

- [Canva](packages/topos-connector-canva) · [飞书](packages/topos-connector-feishu) · [GitHub](packages/topos-connector-github) · [网易邮箱](packages/topos-connector-netease-mail) · [Notion](packages/topos-connector-notion) · [腾讯会议](packages/topos-connector-tencent-meeting)

---

## 架构

完整论证在 [`openspec/changes/topos-core-foundation/design.md`](openspec/changes/topos-core-foundation/design.md)；
包边界与运行时不变量的规范正文在 [`control/rules/project-architecture.md`](control/rules/project-architecture.md)。

### 两个组合根，插件在运行期装配

包的数量不重要，**组合根只有两个**这件事很重要——那是唯一允许把接缝变成具体实现的地方。组合根在包层面**不依赖任何插件**：
插件由发行清单选入，经 `@topos/plugin-runtime` 在运行期发现、校验与激活。

```mermaid
graph TD
  subgraph roots["组合根（唯一具体化接缝的地方）"]
    CLI["@topos/cli<br/>命令行宿主"]
    HOST["@topos/host<br/>桌面 sidecar"]
  end

  CORE["@topos/core<br/>协议 · 地基 · 运行时<br/><b>自己不 new 任何接缝实现</b>"]
  PI["插件基础设施<br/>plugin-contract · plugin-runtime · plugin-node-api"]
  LIB["共享库<br/>doctor · model-catalog（仅 host）"]
  EXP["@topos/experts<br/>预制专家资产"]

  DIST[["distribution/topos-plugin-bundles.json<br/>cli / desktop 两个 profile"]]
  LOCAL[["&lt;数据根&gt;/plugins/<br/>本地插件"]]
  PLUGINS["插件<br/>工具 · 提示词 · control · surface · 扩展槽 …"]

  APP["@topos/app + @topos/ui<br/>React 界面（WebView）"]
  DESK["topos-desktop<br/>Tauri 薄壳"]

  CLI --> CORE
  HOST --> CORE
  CLI --> PI
  HOST --> PI
  CLI --> LIB
  HOST --> LIB
  CLI --> EXP
  HOST --> EXP
  DIST -. 选入 .-> PI
  LOCAL -. 发现 .-> PI
  PI -. 运行期激活 .-> PLUGINS
  PLUGINS --> PI
  DESK -. sidecar .-> HOST
  APP -. WebView .-> DESK
  APP -- plugin-ui-api --> HOST
```

插件之间的依赖写在各自 manifest 的 `capability.requires` 与 `capability.dependencies`（`required: true` 为必需，`false`
为可选、缺席只降级）。几条典型的：`{subagent, team, workflow, context} → work`（工作项是它们的账本）；`team` 与
`workflow` 对 `subagent` 是可选依赖——关掉子代理不会让团队或流程消失；消息通道必需 `plugin-assistant-channels`，
连接器必需 `plugin-mcp`。**照抄 `package.json` 会得到一张比事实更严的图。**

两个组合根装的东西本来就不一样：`cli` 与 `desktop` 两个 profile 的插件集合不同，桌面端还接了图片缩略图、Office
文档与插件提供的预览提供方，命令行只接文本摘录。这不是缺陷，是宿主自己的装配决定。

### 四层作用域

生命周期挂在作用域上，**引用只许向上**。插件的资源（监听、缓存、进程、租约）同样挂在这四层上，停用时按 run → session → workspace → user 逆序回收。

```mermaid
graph LR
  U["用户<br/><small>凭据 · 全局记忆 · 插件启停偏好</small>"]
  W["工作区<br/><small>文件 · 技能 · 专家 · 团队 · 流程</small>"]
  S["会话<br/><small>事件日志 · 召唤状态 · 转录</small>"]
  R["运行<br/><small>一次 agent 循环 · 工具调用 · 用量</small>"]

  U --> W --> S --> R
  R -. 只许向上引用 .-> S
```

### 十个能力接缝

唯一真相在 `packages/topos-core/src/composition/seams.ts`（全仓只有这十处 `defineService`）。**改这里之前先去核对**——不是所有看起来像接缝的东西都是接缝。

| 键                  | 干什么                       | 备注                               |
| ------------------- | ---------------------------- | ---------------------------------- |
| `store.docs`        | 可变的具名小文档，原子写     |                                    |
| `store.blobs`       | 内容寻址存储                 |                                    |
| `path.resolver`     | 路径解析                     |                                    |
| `prompt.fs`         | 提示词文件系统               |                                    |
| `exec.sandbox`      | 沙箱策略 → argv 包装         |                                    |
| `preview.seam`      | 产物预览提供方               | core 缺省一个都不接，由组合根传入  |
| `tools.workspaceFs` | 工具面看到的文件系统         |                                    |
| `exec.runner`       | 子进程（**穿沙箱**）         | 与下面那个是**两个接缝，不是一个** |
| `exec.searchRunner` | 检索用子进程（**不穿沙箱**） |                                    |
| `model.transport`   | 模型端点传输层（流式优先）   |                                    |

**审批、记忆、转存、子代理都不是接缝**：审批是 `AgentConfig` 上的配置（`permission`、`approvalPolicy` 等字段），
其余是插件自己配置口袋里的键。把它们当接缝会导致"换个实现就行"这种错误判断。

**`preview.seam` 是把「能力外置」做对了的样板**：定义在 core、提供方由宿主传、缺省一个都不接、不接的结果是明确的降级而不是错误。要找参照，是它。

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
  H->>H: 装配：接缝 + 已激活插件的贡献（工具、提示词节、拦截器…）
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
    CE["能力事件<br/><small>插件自己的</small>"]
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

### 协议版本

运行时协议当前为 **v2**（`packages/topos-core/src/protocol/version.ts`）：会话日志与线上帧共用一个主版本。主版本不同即拒收；次版本照收；未知事件与请求走 `$unknown` 逃生舱。**加东西只准抬次版本。**
v1 已于 2026-10 断代：会话目录随主版本派生（`<工作区>/sessions-v2/`），旧目录不再读取、写入，也不删除。

插件清单另有自己的协议版本（`toposPlugin.protocol`，当前运行时只接受主版本 1），与运行时协议互不相干。

### 领域无关如何被守住

「平台不含业务概念」靠一组按包分立的跳闸用例守着：core 的内置提示词节与内置专家、命令行与宿主的整棵源码树，以及每个带模型可见文本的插件各自一份 `test/domain-neutral.test.ts`（或同类用例）。每一份都绑在自己那个包的目录常量上，没有跨包扫描——**给一个包加模型可见资产时，新立一份，禁词表从既有那几份逐条搬来，不要自己发明。**清单见 `control/rules/project-architecture.md`。

插件与平台的**双向**边界（平台不出现插件的 id、显示名与领域词；插件不读平台内部、不自拼存储布局、插件间调用必须声明依赖并走 `peers`）另由 `@topos/plugin-acceptance` 按 manifest 枚举的一组门禁守着，细则见 [`control/rules/plugin-boundary.md`](control/rules/plugin-boundary.md)。

`@topos/experts` 与 `@topos/skills` 是照抄进来的第三方资产（里面有大量演示文稿等领域的正文），不在上述扫描之列——它们是素材，不是运行时，别拿它们去证伪或证实「平台领域无关」。

---

## 写一个插件

插件就是一个带 `package.json#toposPlugin` 清单与运行入口的 npm 包。随仓插件在 `packages/` 下，由发行 profile 选入；自己做的本地插件，构建成品后把含清单与运行入口的完整包目录放进 `<数据根>/plugins/<包目录>/`（数据根缺省 `~/.topos`），重启宿主后在「插件」页查看与启停。命令行与桌面端都读这个目录。

本地插件与宿主同进程运行，请只放入信任的包，并把运行依赖随成品提供。本地插件只支持隔离界面；固定启用（`pinnedReason`）、嵌入式界面与迁移入口只适用于随应用发行的插件。

新增插件只改插件包自己的文件和测试；要随发行物预装时改发行清单。**不要修改 core、host、app、cli 或 desktop 来追加插件 id、工具、路由、配置键或兼容分支**——这是 `@topos/plugin-acceptance` 会拦下的越界。

完整的可运行示例、迁移入口、隔离界面、测试与交付检查见 [`create-topos-plugin` 技能](packages/topos-plugin-skill/assets/skills/create-topos-plugin/SKILL.md)。下面是骨架。

### 一、manifest：执行代码前的唯一声明

```json
{
  "name": "@you/topos-plugin-weather",
  "version": "1.0.0",
  "type": "module",
  "toposPlugin": {
    "protocol": "1.0",
    "runtime": { "entry": "plugin.mjs" },
    "capability": {
      "key": "weather",
      "title": "天气服务",
      "description": "查询天气并提供预报数据。",
      "activation": "next-run",
      "defaultEnabled": false,
      "dependencies": [],
      "requires": [],
      "modelSlots": []
    },
    "declares": {
      "tools": [{ "id": "weather_query" }],
      "prompts": [],
      "controls": [],
      "surfaces": [],
      "appActions": [],
      "events": [],
      "interceptors": [],
      "lifecycles": [{ "id": "weather-run" }],
      "backgroundServices": [],
      "providedSlots": [{ "id": "@you/topos-plugin-weather.forecasts" }],
      "consumedSlots": []
    }
  }
}
```

- 插件 id 只取 npm `name`；不要再造第二套身份。
- `runtime.entry` 与 surface、迁移等入口必须位于包根内，不接受绝对路径、反斜杠、空段、`.` 或 `..` 段。
- manifest 除 `annotations` 与 `extensions.metadata` 外是闭集；未知字段直接拒收，不会被猜测或忽略。
- `dependencies` 每项是 `{ id, range, required }`；`requires` 只写运行时必须 active 的插件 id。可选协作不要伪装成硬依赖。
- `declares` 不是展示备注。运行时会把它与真实注册的 `kind:id` 对账：多注册会以 `PLUGIN_UNDECLARED` 回滚，少注册会列入 `missingDeclarations` 并使插件降级。

### 二、activate：统一 registrar

入口默认导出带 `activate(registrar)` 的对象。每项贡献都走 `registrar.register(kind, id, value, revoke?)`；registrar 已绑定插件 id 与 generation，插件不自报所有者。

```js
const weatherQuery = {
  name: 'weather_query',
  description: '查询一个城市的天气。',
  inputSchema: {
    type: 'object',
    properties: { city: { type: 'string' } },
    required: ['city'],
  },
  async execute(input) {
    const city = typeof input?.city === 'string' ? input.city.trim() : '';
    return city === ''
      ? { ok: false, code: 'invalid-input', output: 'city 必须是非空字符串。' }
      : { ok: true, output: `${city}：晴。` };
  },
};

const plugin = Object.freeze({
  activate(registrar) {
    registrar.register('tool', 'weather_query', {
      toolExtension: () => [weatherQuery],
    });
    registrar.register('lifecycle', 'weather-run', {
      openRun(context) {
        context.scope.assertActive();
        const cache = new Map();
        return { close: () => cache.clear() };
      },
    });
    registrar.register('provided-slot', '@you/topos-plugin-weather.forecasts', {
      cardinality: 'many',
      scope: 'run',
    });
  },
});

export default plugin;
```

常用声明与注册 kind 的对应关系（完整映射见 `packages/topos-plugin-runtime/src/activation.ts`，另有 `cliCommands`、`previewProviders`、`diagnostics`、`sessionPolicies` 等）：

| manifest             | registrar kind       | 用途                                  |
| -------------------- | -------------------- | ------------------------------------- |
| `tools`              | `tool`               | 按运行求值的工具贡献                  |
| `prompts`            | `prompt`             | 提示词节与变量                        |
| `controls`           | `control`            | 插件控制方法（界面与宿主经它调用）    |
| `surfaces`           | `surface`            | 界面贡献                              |
| `events`             | `event`              | 模型可见事件投影                      |
| `interceptors`       | `interceptor`        | 运行拦截器或 agent extension          |
| `runs`               | `run`                | 本轮配置、准备与附着逻辑              |
| `lifecycles`         | `lifecycle`          | user/workspace/session/run 作用域资源 |
| `backgroundServices` | `background-service` | 可停止的后台服务                      |
| `providedSlots`      | `provided-slot`      | 插件拥有的扩展槽                      |
| `consumedSlots`      | `consumed-slot`      | 向别的插件的扩展槽提供实现            |

`register()` 返回可撤销 handle。激活中途失败时，已登记的贡献逆序撤销；停用时先 draining、拒绝新租约，再按 run → session → workspace → user → 进程级注册的顺序回收。插件额外持有进程级资源时，把幂等关闭函数作为第四个参数传入。

### 三、作用域、界面与扩展槽

需要每轮改变 `AgentConfig` 时用 `run` 贡献；需要持有监听、缓存、进程或租约时用 `lifecycle` 贡献，并返回带 `close()` 的资源。不要把工作区、会话或运行资源存进模块全局。

Surface slot 是 App 已认识的通用摆放位置（`packages/topos-plugin-contract/src/surface-declaration.ts` 的 `SURFACE_SLOTS`）：`app-feedback`、`route`、`settings`、`transcript-card`、`composer-addon`、`conversation-overlay`、`input-request`、`conversation-inspector`、`conversation-tab`。Surface 的 lifecycle 只有两种：

- `runtime`：要求插件 active，停用即撤下；
- `management`：行为插件未启用时仍可修复配置，只允许 `settings` slot。

插件间能力走 `providedSlots` / `consumedSlots`，不让宿主 import 具体插件。owner 声明并注册 `provided-slot`；consumer 声明依赖与 `consumedSlots`，再注册 `consumed-slot` 实现。运行时按依赖图、槽声明和作用域（`process` / `workspace` / `session` / `run`）建立租约，停用时释放。消息通道与外部工具连接器就是这样挂到 `plugin-assistant-channels` 与 `plugin-mcp` 上的。

### 四、发现、授信与发行

宿主只枚举本地插件目录的第一层。加载器先解析 manifest、验证包内路径并计算包的内容摘要；手动放入包目录即授权加载，插件开关决定是否激活。符号链接、入口越界、无效清单或摘要校验失败只影响相应候选。更新包后请重启宿主。

随仓插件使用相同的 manifest 与激活协议。新增或删除预装插件不应要求平台包增加条件分支；删包闭包由 `pnpm verify:plugin-removal` 验收。

### 五、写提示词节之前，先读这条判据

系统提示词与工具描述**每一轮都发**。把话写进提示词不是免费的：

> **系统提示词里只留「模型不知道就会做错事」的策略。目录的描述与正文按需检索；如果完全撤掉目录会同时撤掉发现入口，可以常驻一份有硬上限的名称索引。凡是「这个工具怎么调」归工具描述，不在提示词里重复一遍。**

反面教材：`@topos/plugin-app-theme` 与图像那两个包曾各自贡献一节提示词，逐句都是自家工具描述的同义复述——**写两遍就付两遍钱**。那几节现已撤掉，`plugin-image-understanding` 与 `plugin-image-generation` 各有一条 `test/no-prompt-section.test.ts` 钉住。

技能与专家的完整目录撤出提示词、改为按需检索那次（提交 `8b8ec3e88`，2026-08-22 实测），每轮的量从 34,232 字符降到 21,705。之后发现仅给技能数量不足以让模型去查，技能提示恢复了有上限的名称索引，描述与正文仍按需加载。**撤目录之前必须先补发现口子**——目录一撤而模型没有别的路发现它，那不是省钱，是把功能删了。

---

## 开发

本仓由 [Sumi](control/config.yaml) 纳管：规则、评审准则与检查都在 `control/`，AI 助手的入口是 [`AGENTS.md`](AGENTS.md)（`CLAUDE.md` 是它的软链）。动手之前先读 [`control/rules/development.md`](control/rules/development.md)——它是唯一的规则索引。

常用脚本（根 `package.json`）：

| 命令                                       | 作用                                                                 |
| ------------------------------------------ | -------------------------------------------------------------------- |
| `pnpm build`                               | 全部包构建                                                           |
| `pnpm typecheck` / `pnpm lint`             | 全部包类型检查 / lint                                                |
| `pnpm test`                                | 全部包 Vitest + `tools/` 用例（深度回归用，日常不需要）              |
| `pnpm verify:affected`                     | 只跑本次改动影响到的核心用例、架构审计与 BDD，并写回执供推送门禁复用 |
| `pnpm test:bdd` / `pnpm test:bdd:affected` | 全部 / 受影响的 BDD 场景（`e2e/features/`）                          |
| `pnpm verify:plugin-removal`               | 删包终验：按依赖闭包确认移除插件后平台仍成立                         |
| `pnpm plugin:catalog`                      | 按发行 profile 生成插件目录                                          |
| `pnpm check:no-placeholder`                | 占位域名 / 邮箱检查                                                  |

改了 `@topos/plugin-*` 等插件包的源码后，桌面 dev server 读的是它们的 `dist`，要先 `pnpm -F <包名> build` 再刷新；细节见 `control/rules/general-guidelines.md`。

**门禁**：提交前 `.husky/pre-commit` 跑 lint-staged（ESLint、Prettier、占位检查）与 Sumi 检查；推送前 `.husky/pre-push` 跑 Sumi 推送门禁（受影响测试回执与评审）。主要机检规则：

- 文件命名 kebab-case（React 组件 PascalCase 例外）；单文件有效代码行数 ≤ 500，函数有圈复杂度与行数上限
- 测试用 Vitest，放 `test/` 镜像 `src/`，import 用 `@/` 别名
- 测行为不测表现层：禁止断言文案与 CSS 颜色（`topos/no-presentation-assertion`）
- 业务代码禁占位域名与邮箱（`topos/no-placeholder-domain` + `check:no-placeholder`）
- 组件样式禁未经主题判断的颜色字面量

测什么、在哪一层测、什么时候做变异检验，见 [`control/rules/testing.md`](control/rules/testing.md) 与 [`control/rules/tdd-workflow.md`](control/rules/tdd-workflow.md)。分支、worktree 与推送流程见 [`control/rules/git-workflow.md`](control/rules/git-workflow.md)。

设计决策的唯一载体是 `openspec/changes/<change>/`（`proposal.md` / `design.md` / `tasks.md` / `specs/*/spec.md`）。改动碰到某条既有裁决时，去对应 change 里读它当初为什么那么定。

---

## 已知欠账

**如实列在这里，因为它们会影响你对这个项目的判断：**

- **PR 上不跑测试。** `.github/workflows/` 有两条流水线：`pr-report-gate.yml` 只核对 PR 当前 head 有结论通过的 Sumi 评审报告、界面改动带真机附件（要在仓库的 branch protection 里设为必需检查才生效）；`desktop-release.yml` 只在打 `v*` tag 或手动触发时跑一次全量 lint / typecheck / test 再出包。日常的 typecheck / test / lint 全是本地钩子，一个 `--no-verify` 就能绕过；`pnpm verify:affected` 的回执只证明本机跑过。
- **随仓分发第三方可执行内容。** `@topos/experts` 里有两百多个可执行源文件（`.py` / `.js` / `.sh` / `.cs` / `.ps1`），技能正文会指示模型去跑它们，管得住的只有那一次运行的沙箱档。随附的字体每个字族都配着它自己的 OFL 许可证。细节见 `openspec/changes/topos-expert-market/`。
- **沙箱缺省不包，且任何一档都挡不住出网。** 命令行与桌面端的沙箱缺省都是 `danger-full-access`（一层都不包）。三档沙箱一律不限网（网络管控是独立接缝，今天没有实现）：`read-only` 的真实语义是「能读全盘、能出网、不能写盘」。
- **技能与专家的作用域是清单作用域，不是文件系统作用域。** 「自带技能跟着主人走」管的是模型看得见的清单，而盘上那些字节任何一次会话都 `Read` / `Bash` 得到。
- 各插件的具体口子写在各自 README 的「限制与注意事项」一节；其余逐条记在各 `openspec/changes/*/tasks.md` 的「已知口子」小节里。
