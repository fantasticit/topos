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

需要 Node ≥ 22 与 pnpm。当前检出里已没有 Git LFS 管理的文件；只有推送的提交里带 LFS 内容（历史分支上的旧图集）时，
`.husky/pre-push` 才要求安装 [Git LFS](https://git-lfs.com) 并在门禁通过后上传 LFS 对象。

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
topos skill list|add|remove|enable|disable
topos expert list|show
topos artifact list|show|get
```

桌面端是 Tauri 薄壳 + sidecar 进程，领域 API 一律走 sidecar（见 `packages/topos-desktop`）。

---

## 架构

### 协作服务部署

云端资料与 HTML 页面协作需要一个持续运行的 Topos 服务。服务要求 Node.js ≥ 24，默认只监听本机回环地址；远端访问须由现有 TLS 反向代理转发 HTTP 与 WebSocket。代理应限制请求体和登录尝试频率，并确保只有授权管理员能访问数据库文件。不要将服务的明文 HTTP 端口直接暴露到公网。

```bash
pnpm --filter @topos/collab-server build
python3 -c 'import getpass,sys;sys.stdout.write(getpass.getpass())' | node packages/topos-collab-server/dist/cli.js user create admin@localhost --database /var/lib/topos/collab.sqlite
node packages/topos-collab-server/dist/cli.js serve --database /var/lib/topos/collab.sqlite --host 127.0.0.1 --port 8787
```

管理员用同一条 `user create` 命令建立其他受邀账号，并通过安全渠道分发账号口令。桌面端在「我的文件 → 云端资料」或「协作页面」登录同一服务；本机地址缺省为 `http://127.0.0.1:8787`。云端资料按账号隔离，可管理文件夹、上传、检索、收藏、移动、下载和恢复历史版本；本地产物可从预览直接回存云端。Agent 可检索和读写当前账号的云端文字文件。单个上传文件上限为 8 MB；同名文件须选择保留两个或替换并保留旧版本。图片可在界面预览，PDF 在插件隔离界面中通过下载查看。登录后也可从 HTML 产物创建协作页面，所有者以邮箱邀请编辑者或只读者；受邀者接受邀请后才能访问。页面链接本身不授予权限。服务数据存在指定 SQLite 文件；备份时先停止服务，再复制数据库文件。生产环境的 TLS 域名、证书和服务进程管理由部署者提供。

当前桌面会话的协作令牌保存在 sidecar 内存中；sidecar 重启后需要重新登录。HTML iframe 不持有令牌，只能通过受控代理访问所属页面的数据表。

页面编辑器维护 `index.html`；Agent 的 `collab_page_read` / `collab_page_edit` 可基于版本新增或修改同页文本文件。预览从当前版本加载相对引用的 JS、CSS 与 SVG；二进制资源需在 HTML 中内嵌为数据 URL。

### 组合根与协作服务

核心运行时的接缝由命令行与桌面宿主装配。协作服务是独立的第三个进程，负责跨设备账号、页面版本、评论与数据表的权威存储。

```mermaid
graph TD
  subgraph roots["组合根（唯一具体化接缝的地方）"]
    CLI["@topos/cli<br/>命令行宿主"]
    HOST["@topos/host<br/>桌面 sidecar"]
  end

  CORE["@topos/core<br/>协议 · 地基 · 运行时<br/><b>自己不 new 任何接缝实现</b>"]
  COLLAB["@topos/collab-server<br/>跨设备协作服务（独立进程）"]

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
  ART -.经 sidecar 访问.-> COLLAB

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

**命令行与桌面宿主装配的能力本来就不一样**——命令行没有上下文管理面与团队管理界面，桌面端没有预览提供方。协作服务单独运行，不装配 agent 工具。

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

所有业务插件与 provider 使用同一条协议。随仓插件位于 `packages/topos-plugin-*`，用户安装插件
位于 `<TOPOS_HOME>/plugins/<一层目录>/`；两者都由 `package.json#toposPlugin` 发现、由同一个
registrar 激活。差别只在来源、授信与发行策略，不在 manifest 或运行 API。

新增插件只改插件包自己的文件和测试。要随发行物预装时，改发行 profile/catalog；不要修改
core、host、app、cli 或 desktop 来追加插件 id、工具、路由、配置键或兼容分支。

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
- `runtime.entry` 与 surface、迁移等入口必须位于包根内，不接受绝对路径、反斜杠、空段、
  `.` 或 `..` 段。
- manifest 除 `annotations` 与 `extensions.metadata` 外是闭集；未知字段不会被猜测或忽略。
- `dependencies` 是包加载依赖；`requires` 只写运行时必须 active 的插件 id。可选协作不要伪装成
  硬依赖。
- `declares` 不是展示备注。运行时会把它与真实注册的 `kind:id` 对账：多注册会以
  `PLUGIN_UNDECLARED` 回滚，少注册会列入 `missingDeclarations` 并使插件降级。

### 二、activate：统一 registrar 与 contribution

入口默认导出带 `activate(registrar)` 的对象。每项贡献都走
`registrar.register(kind, id, value, revoke?)`；registrar 已绑定插件 id 与 generation，插件不自报
所有者。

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

常用声明与注册 kind 的对应关系：

| manifest             | registrar kind       | 用途                                  |
| -------------------- | -------------------- | ------------------------------------- |
| `tools`              | `tool`               | 按运行求值的工具贡献                  |
| `prompts`            | `prompt`             | 提示词目录与变量                      |
| `controls`           | `control`            | 插件控制方法                          |
| `surfaces`           | `surface`            | 隔离界面运行贡献                      |
| `events`             | `event`              | 模型可见事件投影                      |
| `interceptors`       | `interceptor`        | 运行拦截器或 agent extension          |
| `runs`               | `run`                | 本轮配置、准备与附着逻辑              |
| `lifecycles`         | `lifecycle`          | user/workspace/session/run 作用域资源 |
| `backgroundServices` | `background-service` | 可停止的后台服务                      |
| `providedSlots`      | `provided-slot`      | 插件拥有的扩展槽                      |
| `consumedSlots`      | `consumed-slot`      | 向扩展槽提供的实现                    |

`register()` 返回可撤销 handle。激活中途失败时，已经登记的贡献逆序撤销；停用时先 draining，
拒绝新租约，再按 run → session → workspace → user → process registration 的顺序回收。插件额外
持有进程级资源时，把幂等关闭函数作为第四个参数传入。

### 三、slot 与 lifecycle

资源归属四层作用域：user → workspace → session → run，引用只许向上。需要每轮改变
`AgentConfig` 时使用 `run` contribution；需要持有监听、缓存、进程或租约时使用 `lifecycle`
contribution，并返回带 `close()` 的资源。不要把工作区、会话或运行资源存进模块全局。

Surface slot 是 App 已认识的通用摆放位置：`route`、`settings`、`transcript-card`、
`composer-addon`、`conversation-overlay`、`input-request`。Surface 的 lifecycle 只有：

- `runtime`：要求插件 active，停用即撤下；
- `management`：行为插件未启用时仍可修复配置，只允许 `settings` slot。

插件间能力走 `providedSlots` / `consumedSlots`，不让 host import 具体插件。owner 声明并注册
`provided-slot`；consumer 声明包依赖与 `consumedSlots`，再注册 `consumed-slot` provider。运行时
按依赖图、槽声明和作用域建立租约，停用时释放。

### 四、发现、授信与发行

用户插件目录只枚举一层。加载器先解析 manifest、验证包内路径并计算整棵包的摘要，用户批准前
不执行入口代码；符号链接、入口越界、manifest 非法或摘要失败只拒绝该候选。批准绑定具体内容
摘要，文件变化后需要重新批准；批准允许加载，能力开关决定是否激活。

随仓插件使用相同 manifest 与 activation 协议，由发行 profile/catalog 选择预装集合。新增或删除
预装插件不应要求平台五包增加条件分支。完整的可运行示例、migration 入口、isolated surface、
测试与交付检查见 `packages/topos-plugin-skill/assets/skills/create-topos-plugin/SKILL.md`。

### 五、写提示词节之前，先读这条判据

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
