# Topos

一个**通用 agent 运行时**。名字取自希腊语 τόπος（场所），亦即 Grothendieck 的拓扑斯——一个自带内蕴逻辑的独立世界。

它**领域无关**：不含、也不得含任何宿主业务的概念。

**这条承诺守在哪、不守在哪，说清楚**——跳闸用例扫的是**运行时那一半**，共**五个面、
六份用例**（内置提示词节那一面被两份用例各扫一遍）：

| 扫什么                                        | 用例                                                                             |
| --------------------------------------------- | -------------------------------------------------------------------------------- |
| `@topos/core` 内置提示词节                    | `test/prompt/builtin-sections.test.ts`、`test/composition/prompt-audits.test.ts` |
| `@topos/core` 内置专家                        | `test/composition/builtin-assets.test.ts`                                        |
| `@topos/plugin-skill` 内置技能                | `test/builtin-skills.test.ts`                                                    |
| `@topos/plugin-wiki` 提示词节与缺省 SCHEMA.md | `test/domain-neutral.test.ts`                                                    |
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

需要 Node ≥ 22、pnpm 与 [Git LFS](https://git-lfs.com)（桌宠图集走 LFS；没装的话检出的是指针文本，
桌宠加载失败、资产用例变红）。clone 之前执行一次 `git lfs install`；若已经 clone，补一句
`git lfs pull`。LFS 对象由 `.husky/pre-push` 在门禁通过后上传——**跳过钩子推送的人要自己补一句
`git lfs push origin <分支>`**，否则远端只有指针。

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

### 十八个包，**两个组合根**

包的数量不重要，**组合根只有两个**这件事很重要——那是唯一允许把接缝变成具体实现的地方。

```mermaid
graph TD
  subgraph roots["组合根（唯一具体化接缝的地方）"]
    CLI["@topos/cli<br/>命令行宿主"]
    HOST["@topos/host<br/>桌面 sidecar"]
  end

  CORE["@topos/core<br/>协议 · 地基 · 运行时<br/><b>自己不 new 任何接缝实现</b>"]

  subgraph blocks["十一个能力块（同进程 · 同信任级）"]
    WORK["plugin-work<br/><i>另外几块的地基</i>"]
    SUB["plugin-subagent"]
    TEAM["plugin-team"]
    FLOW["plugin-workflow"]
    CTX["plugin-context"]
    MEM["plugin-memory"]
    ART["plugin-artifact"]
    SKILL["plugin-skill"]
    THEME["plugin-app-theme"]
    IU["plugin-image-understanding"]
    IG["plugin-image-generation"]
  end

  DOCTOR["@topos/doctor<br/><i>不是宿主：自己不具体化任何接缝</i>"]
  APP["@topos/app<br/>React 界面（跑在 webview 里）"]
  DESK["topos-desktop<br/>Tauri 薄壳"]
  EXP["@topos/experts<br/>预制专家与专家团资产"]

  CLI --> CORE
  HOST --> CORE
  CLI --> blocks
  HOST --> blocks
  HOST --> EXP
  CLI --> DOCTOR
  HOST --> DOCTOR
  APP --> DOCTOR
  DESK -.sidecar.-> HOST
  APP -.webview.-> DESK

  SUB --> WORK
  TEAM --> WORK
  TEAM --> SUB
  FLOW --> WORK
  FLOW --> SUB
  CTX --> WORK
```

横向依赖**三条，都是单向的**：

- `{subagent, team, workflow, context} → work`——工作项是它们的账本；
- `team → subagent`——「成员不许派子代理」这条规矩的主人是团队；
- `workflow → subagent`——流程实例化时要一个指派键（`instantiate.ts` 引的
  `subagentAssignee`）。这条边此前既没写在这句话里、也没画进上面那张图。

**运行期依赖比这张图更松。** `host-capabilities.ts` 的 `requires` 只写运行时真要求对方
装着的那些：后两条都只是为了一个常量与一条禁令，关掉子代理不会让团队或流程消失。
照抄 `package.json` 会得到一张**比事实更严**的图，而它的后果同样不响。

**两个组合根装的东西本来就不一样**——命令行没有上下文管理面与团队管理界面，桌面端没有预览提供方。这不是缺陷，是宿主自己的装配决定。

### 四层作用域

生命周期挂在作用域上，**引用只许向上**。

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

**`preview.seam` 是本仓唯一一个把「能力块外置」做对了的样板**：定义在 core、提供方由宿主传、缺省一个都不接、不接的结果是明确的降级而不是错误。要找参照，是它。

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

先分清**两种插件**，它们的信任模型完全不同：

```mermaid
flowchart TD
  Q{"你的能力<br/>要不要随仓发布？"}
  Q -->|"是：进主干"| CB["<b>编译期能力块</b><br/>packages/topos-plugin-*"]
  Q -->|"否：第三方分发"| KP["<b>运行时内核级插件</b><br/>&lt;home&gt;/plugins/&lt;单层目录&gt;"]

  CB --> CB1["由组合根经 AgentConfig 装配"]
  CB1 --> CB2["可注册四类东西<br/>（三类经 @topos/core/extension，<br/>工作项执行体经 @topos/plugin-work）"]

  KP --> KP1["用户当场点头授信<br/>（带内容摘要）"]
  KP1 --> KP2["import() 后调 activate(registry)"]
  KP2 --> KP3["注册面六个方法<br/>（没有 addWorkExecutor）"]
```

### 一、编译期能力块

由组合根显式装配。**四类可注册的东西，但入口不在同一个包**——前三类经
`@topos/core/extension`，工作项执行体随工作项整块搬去了 `@topos/plugin-work`
（core 的 `extension/index.ts` 里那段注释就是这条纠正：D5 开放的那个键空间本来就属于
工作项那一块，留在 core 的扩展面上等于让 core 认识一个它不再拥有的概念）：

| 注册什么              | 入口                                                            | 代价                                                      |
| --------------------- | --------------------------------------------------------------- | --------------------------------------------------------- |
| 模型可见事件 + 投影器 | `registerModelVisibleEvent`                                     | core 不解释扩展事件，**无法机检**它的「模型可见即已记录」 |
| 运行拦截器            | `registerRunInterceptor`                                        | 顺序由显式 `order` 定，冲突要人来裁                       |
| 提示词节              | `createPromptRegistry().register`                               | order 区间受限，**插不到安全约束节之前**                  |
| 工作项执行体          | `createWorkExecutorRegistry().register`（`@topos/plugin-work`） | 漏注册会让项停在进行中（有停摆出口报警）                  |

**工具与派生运行不在这张表里**：它们走 `AgentConfig` 的 `extraTools` / `toolExtensions` / `agentExtensions`，由组合根显式递进去。这不是遗漏——两者贡献的工具都要受专家白名单裁剪，而白名单是**按运行**的；做成全局注册表就等于让"这次运行有哪些工具"从配置里答不出来。

**提示词节请先读下面那条判据再写。**

### 二、运行时内核级插件

住在 `<home>/plugins/<目录>/`——**那个目录必须是单层**。发现逻辑只 `readdir` 一层
（`node/kernel-plugins.ts` 的 `discoverKernelPlugins`），因此 `plugins/@you/plugin-weather/`
这种嵌套目录**永远发现不了**：扫到 `@you` 那一层读不出 `package.json`，只会留下一条拒绝痕。
包名本身照常可以带 scope（插件 id 取自 `package.json` 的 `name`，与目录名是两回事）。

`package.json` 里声明：

```jsonc
{
  "name": "@you/plugin-weather",
  "version": "1.0.0",
  "toposKernel": {
    "entry": "dist/index.mjs", // 包根下的相对路径，不得越出包根
    "registers": {
      "tools": ["weather_query"], // 这几栏是**声明**，用于展示与审计
      "experts": [], //   —— 不是强制：插件与 core 同权限
      "prompts": [], // 每条是 { id, order, when }（when 必填）；id 须带 `<插件 id>.` 前缀，order 落在 [50,89]
      "events": [],
      "interceptors": [], // 每条是 { id, order }；order 必须 >= 100，让在内置七条之后
      "commands": [], // 斜杠命令名
      "ui": [], // 前端入口，同一条越界规矩
    },
  },
}
```

入口模块的形状**只有一个 `activate`**：

```js
export function activate(registry) {
  registry.addToolExtension({/* 按运行求值，因此拿得到这次装配真正在用的 RunContext 与工具表 */});
  registry.addExpertSource(source); // 贡献专家：与工作区那层是同一种东西
  registry.addPromptDirectory(dir); // 目录下每个 .md 自带 frontmatter（id / order / when）
  registry.addModelVisibleEvent(type, project); // 登记读侧：某类会话事件怎么变成模型历史
  registry.addRunInterceptor(interceptor); // 登记写侧/运行期判断，order 必须 >= 100
  registry.addSlashCommand(command); // 动作只有 send / insert 两种，闭集
}
```

`activate` 拿到的注册面是**六个方法**：`addToolExtension` · `addExpertSource` ·
`addPromptDirectory` · `addModelVisibleEvent` · `addRunInterceptor` · `addSlashCommand`。
**没有 `addWorkExecutor`**——`WorkExecutor` 住在 `@topos/plugin-work`，把它塞回这里，
要么让 core 反向依赖 `@topos/plugin-work`（包环），要么在 core 里复制一份类型定义
（第二个真相来源），两条都推翻上一节那条已经写下来的裁决。要给第三方开这一类，
正确形状是宿主把 `@topos/plugin-work` 的执行体注册表递进插件注册面，那是另一份 change 的事。

完整的、六个方法都用到的可运行示例，见
`packages/topos-plugin-skill/assets/skills/create-topos-plugin/SKILL.md`。

加载与授信：

```mermaid
sequenceDiagram
  participant L as 加载器
  participant U as 用户
  participant T as 授信账本<br/>&lt;home&gt;/users/plugin-trust.json
  participant P as 插件模块

  L->>L: 读 package.json 的 toposKernel
  L->>T: 查这份内容摘要批过没有
  alt 没批过 / 内容变了
    L->>U: 当场确认（列出它声明注册什么）
    U-->>L: 批准 / 拒绝
    Note over L,U: 拒绝是默认；<br/>不是终端（无人可问）时一个都不加载
    L->>T: 记下包名 + <b>内容摘要</b>
  end
  L->>P: import()（此刻它的顶层代码就会跑）
  L->>P: activate(registry)
  P-->>L: 贡献记在**这个包名**下
```

**四件必须说清楚的事**：

1. **插件与 core 同进程、同信任级、不受沙箱限制。** 它能读到这台机器上的凭据。唯一的闸是那一次人工批准。
2. **`registers` 是插件自己写的声明，运行时无法据此限制它的实际行为。** 批准针对的是**某一份具体内容**（记的是内容摘要），不是插件名——内容一变就要重新批。
3. **贡献按包绑名**（`forPlugin`）。两个插件带来同名专家时，用户要做的是删掉其中一个包，而"有人撞了"这句话指不出该删哪个。
4. **提示词节与拦截器比工具危险得多。** 一节提示词**每一次请求都在里面**，一个拦截器**改写每一条进模型的消息**——所以它们各自多两道闸，不是靠自觉：提示词节 id 强制带 `<插件 id>.` 前缀、`order` 限制在 `[50, 89]`，`when` 只许引用宿主按插件 id 自动合成的那个标志（`plugin:<id>`）；拦截器 `order` 必须 `>= 100`，把内置七条（10–60）让在前面。越界或撞 id 一律拒绝注册，不是警告。细节与可运行示例见上面那份 SKILL.md。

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

- **没有 CI 门禁。** `.github/workflows/` 下确实有一条流水线，但它只做桌面端发版
  （`desktop-release.yml`），**不跑 typecheck / test / lint**。所有质量门禁都是本地钩子，
  一个 `--no-verify` 就能绕过，而没有任何一处会在事后发现它被绕过了。
- **随仓分发第三方可执行内容。** `@topos/experts` 里有 245 个可执行源文件（`.py` / `.js` / `.sh` / `.cs`；再算上 3 个 `.ps1` 是 248），技能正文会指示模型去跑它们，管得住的只有那一次运行的沙箱档。随附的 192 个字体现已**每个字族都配着它自己的 OFL 许可证**——原先有 24 个无证的，已全部删除（删前查证过没有任何正文或脚本点名引用它们）。细节见 `openspec/changes/topos-expert-market/`。
- **`read-only` 挡不住出网。** 三档沙箱一律不限网（网络管控是独立接缝，今天没有实现）。`read-only` 的真实语义是「能读全盘、能出网、不能写盘」；`danger-full-access` 一层都不包。
- **技能与专家的作用域是清单作用域，不是文件系统作用域。** 「自带技能跟着主人走」管的是模型看得见的清单，而盘上那些字节任何一次会话都 `Read` / `Bash` 得到。
- 其余口子逐条记在各 `openspec/changes/topos-*/tasks.md` 的「已知口子」小节里。
