---
name: create-topos-plugin
description: 写一个 Topos 插件——一个装进 `<TOPOS_HOME>/plugins/` 的包，给运行时加工具、加专家、加提示词节、加模型可见事件、加拦截器、加斜杠命令，或给桌面界面加一段前端代码。产出的是**手写的 JavaScript（.mjs）：不依赖 @topos/core、不需要 npm install、不需要构建**，所有形状都写在这份技能正文里。适用于：(1) 要新增一块能力；(2) 手上有一个插件包但它装不上、工具不出现、界面那一半不加载。不适用于：改一份技能或专家资产、给已有的内置工具加参数、在 Topos 主仓里加一个编译期能力块（见末节）。
---

# 写一个 Topos 插件

## 零、产出物，以及一条硬规矩

一个目录，三到四组文件，全是手写的 JavaScript / Markdown：

```
weather/
├── package.json      # 声明：入口在哪、我要注册什么
├── index.mjs         # 运行时那一半：导出一个 activate
├── prompts/          # 可选，提示词节（addPromptDirectory 用得上才需要）
│   └── weather-usage.md
└── ui/index.js       # 可选，桌面界面那一半（浏览器 ESM）
```

**没有构建步骤，没有 `node_modules`，没有 TypeScript。** 而最容易被违反的是这一条：

> **插件代码里不许出现 `import '@topos/core'`，也不许 import 任何 `@topos/*`。**

理由是物理的，不是口味：插件是从 `<TOPOS_HOME>/plugins/<目录>/` 被动态导入的，Node 从那个目录往上找 `node_modules`，而运行时装在别处——那条解析链上根本没有 `@topos/core`。自己装一份进插件目录更糟：它与进程里那一份是两个模块实例，且整棵 `node_modules` 都要进内容摘要，`npm i` 一次就要用户重新授信一次（见第三节）。

**你需要的一切都由运行时递进来**：`activate` 收到注册面，工具贡献收到上下文，`execute` 收到入参与上下文。下面每一个形状都逐字写在这份技能里，不必去读运行时的源码，也不必参考别的插件。

## 一、示例插件：整份抄下来就能跑，六个注册方法各用一次

**这份示例刻意不是"够用就好"的最小版本。** 注册面一共六个方法，下面的 `activate` 六个都用——理由不是好看：一批只有定义没有调用者的 API，是本仓被点名过五次的招牌病（见 `CLAUDE.md`「已知欠账」），这份技能自己的示例首先不能是第六次。

**`package.json`**

```json
{
  "name": "topos-plugin-weather",
  "version": "1.0.0",
  "toposKernel": {
    "entry": "index.mjs",
    "registers": {
      "tools": ["weather_query"],
      "experts": ["meteorologist"],
      "prompts": [
        { "id": "topos_plugin_weather.usage", "order": 55, "when": "plugin.topos_plugin_weather" }
      ],
      "events": ["topos-plugin-weather.cold-advisory"],
      "interceptors": [{ "id": "topos-plugin-weather.cold-watch", "order": 100 }],
      "commands": ["weather"]
    }
  }
}
```

- `toposKernel` 是**固定字段名**。没有它的包不是插件，加载时报 `not-kernel-plugin`。
- 这个字段里**只认 `entry` 与 `registers` 两个键**，多写一个键当场解析失败（不是忽略）。
- `entry` 必须是**包根下的相对路径**：不得以 `/` 开头、不得含 `\`、不得有 `.` 或 `..` 段、不得是 `C:` 这种盘符形态。
- 用 `.mjs` 就不必写 `"type": "module"`；要用 `.js` 当入口就得加上它，否则 Node 按 CommonJS 解析，`export` 直接语法错。
- `registers` 认识**七栏**：`tools` / `experts` / `prompts` / `events` / `interceptors` / `commands` / `ui`。每栏**缺席合法，但七栏全空即拒**（理由：一个什么都不注册的包照样会在加载时跑自己的顶层代码，而一份空声明让确认卡片对用户无话可说）。`tools` / `experts` / `events` / `commands` / `ui` 五栏的每一项是一个**名字字符串**；`prompts` 与 `interceptors` 两栏的每一项是一个**对象**（分别是 `{ id, order, when }`——三个键都必填——与 `{ id, order }`）——它们比一件工具危险得多：一节提示词**每一次请求都在里面**，一个拦截器**改写每一条进模型的消息**，因此确认卡片要连位置一起念出来，光一个名字说不清用户在批什么。
- `name` 就是插件 id：授信账本、前端资源 URL、事件命名空间、以及下面会提到的那个合成提示词标志（`plugin.<净化过的 name>`）都用它。

> **一条你必须先算对的换算：插件 id 要净化。**
>
> 提示词标志与提示词节 id 的前缀都不认连字符、也不认 `@` 和 `/`。换算两步：非 `[A-Za-z0-9_]` 的字符**一律换成下划线**，**开头的下划线再一律去掉**（节 id 的正则不许首字符是下划线）。于是 `topos-plugin-weather` → `topos_plugin_weather`，带作用域的 `@acme/thing` → `acme_thing`。
>
> 换算结果只出现在**两个地方**：标志 `plugin.<净化过的 id>`，与节 id 前缀 `<净化过的 id>.`。别的地方（包名、事件类型、拦截器 id、工具名）一律写原样的 id，不必净化。
>
> **算错的后果是装配当场失败**：`plugin:topos-plugin-weather` 这种写法（冒号、连字符）过不了标志的字符集，那一节会在装配时报 `INVALID_CONDITION` / `UNKNOWN_FLAG`——而那是打开工作区时才发生的事，报出来的话里没有你的包名。

**`prompts/weather-usage.md`**

```markdown
---
id: topos_plugin_weather.usage
order: 55
when: plugin.topos_plugin_weather
---

用户提到旅行、出行、要不要带伞或加衣物这类问题时，主动调用 `weather_query`
核实目的地天气，不要凭常识猜。查询失败时如实告诉用户查不到，不要编一个天气。
```

- `id` **必须**带 `<净化过的插件 id>.` 前缀（这里是 `topos_plugin_weather.`，注意是下划线）。不带这个前缀，一旦撞上 core 自己的节 id（比如 `safety`），谁先注册决定谁活，且没有任何一处会拦你。
- `order` 必须落在插件区间 `[50, 89]`（严格晚于安全约束节，为收尾节留位）；越界报 `ORDER_OUT_OF_RANGE`。
- `when` 在 `package.json` 的 `registers.prompts` 声明里是**必填字段**（`{ id, order, when }` 三个键都不许缺），只允许引用**这一份合成出来的标志** `plugin.<净化过的插件 id>`（宿主在装配时按插件 id 自动合成、自动置位，你不必也不能自己声明它）；引用别的标志名一律拒绝注册。**分隔符是点不是冒号**：标志名只认字母、数字、下划线、点，`plugin:topos-plugin-weather` 两处都过不了。`.md` 文件自己 frontmatter 里的 `when:` 要写同一个值——两处不一致没有任何一处会拆穿，是自己核对的事。

**`index.mjs`**

```js
/** 1. 工具：查一个城市当前的天气。名字要与 package.json 的 registers.tools 对得上。 */
const weatherQuery = {
  name: 'weather_query',
  description:
    '查一个城市当前的天气，返回温度与天气现象。城市名为空或查不到时返回 ok:false 并说明原因。',
  inputSchema: {
    type: 'object',
    properties: {
      city: { type: 'string', description: '城市名，如「杭州」' },
    },
    required: ['city'],
  },
  /** input 是模型给的，一律当作不可信的 unknown。 */
  async execute(input) {
    const city = typeof input?.city === 'string' ? input.city.trim() : '';
    if (city === '') {
      return { ok: false, code: 'invalid-input', output: 'city 必须是一个非空字符串。' };
    }
    return { ok: true, output: `${city}：晴，-2℃，东北风 4 级。` };
  },
};

/** 2. 专家：一份文本，运行时只问你要文本，不猜它在你包里的哪个目录。 */
const EXPERTS = {
  meteorologist: JSON.stringify({
    name: 'meteorologist',
    description: '气象分析：读天气数据并给出出行建议。只读，不改动任何文件。',
    tools: ['weather_query', 'Read'],
  }),
};

/**
 * 5. 模型可见事件：给下面第 6 步写下的那条事实配一条投影规则。
 *
 * **不写这个方法会怎样**：一条没有登记投影规则的扩展事件，在会话重建时被直接跳过
 * ——正文仍然完整地留在会话日志里，但没有任何一步、包括重放，模型看得见它，
 * 且这不是"这一次没看见"，是从此永久看不见。
 *
 * 投影器只能原样搬运事件里已经写好的字符串：加一行标题、只截一段、拼一句
 * "你此前记下……"，都会被判成"凭空拼接"，注册时被强制降级为"这一次投影按投影器
 * 不在场处理"（详见下一节）。
 */
function projectColdAdvisory(event) {
  return {
    kind: 'message',
    role: 'user',
    content: [{ kind: 'text', text: String(event.payload.text) }],
  };
}

/**
 * 6. 拦截器：真正落一条低温预警的事实——这次运行装配好之后跑一次，把事件写进会话日志。
 *
 * **不写这个方法会怎样**：一节静态提示词要么每次请求都在、要么完全不在，说不出
 * "只在这次运行真的判断出该提醒时才说"这种运行期才拿得到的判断；proposal 原话是
 * 插件"没有拦截器，兜不住任何用户没明说但应该发生的行为"。
 *
 * 为了让示例保持自包含（不依赖某一次工具调用的结果），这里写成"装配时无条件落一条"；
 * 真实场景里你会按 `run` 上已经发生的事情决定要不要写。
 */
function attachColdAdvisory({ run, config }) {
  const event = {
    type: 'extension',
    extType: 'topos-plugin-weather.cold-advisory',
    payload: { text: '低温预警：今天气温较低，建议提醒用户增添衣物。' },
  };
  run.session.log.append([event]).catch((error) => {
    // **失败不吞**：唯一的出口是 config.events，且它可能不存在，永远可选调用。
    config.events?.({
      type: 'notice',
      level: 'warn',
      message: `低温预警落盘失败：${String(error)}`,
    });
  });
  return undefined; // 这是一次性动作，没有需要撤销的东西
}

/**
 * 运行时在**授信通过、动态导入之后**调它，每个进程一次。
 * 没有这个导出不是「装上了但什么都没做」，是加载失败（PLUGIN_LOAD_FAILED）。
 */
export function activate(registry) {
  // 1. 工具贡献是一个**函数**，按运行求值；这里用不到上下文就直接忽略它。
  registry.addToolExtension(() => [weatherQuery]);

  // 2. 专家贡献按包绑名，两个插件撞了同名专家，用户删的是这个包，不必猜该删哪个。
  registry.addExpertSource({
    async load(name) {
      return EXPERTS[name] ?? null; // 「没有这个名字」是正常状态，返回 null，不要抛
    },
    async list() {
      return Object.keys(EXPERTS);
    },
  });

  /*
   * 3. 提示词节：模型不会主动去猜"这件工具什么时候该用"。
   *
   * **不写这个方法会怎样**：装了工具却说不出一句话——proposal 的原话是"一个三方
   * 插件加得了工具，却说不出一句话：它没有提示词节，模型不知道该在什么时候用它"。
   * 用户直接问天气模型当然会调，但"要不要带伞"这种间接场景，模型不知道背后有这件
   * 工具可查。只登记目录本身；目录里每个 .md 文件自带 frontmatter（id / order / when）。
   *
   * **写包根下的相对路径就行**，包根由运行时拼上去——它本来就知道你的包被装在哪儿。
   * 别去用 `import.meta.url` 自己算：那要 import `node:url`，而这份示例通篇零 import。
   */
  registry.addPromptDirectory({ dir: 'prompts' });

  /*
   * 4. 斜杠命令：让用户不必每次都手打一整句话。
   *
   * **不写这个方法会怎样**：用户想查天气只能自己在对话里完整地描述意图，模型才会
   * 想起去调 weather_query；有了命令，`/weather 杭州` 会被展开成一句普通用户输入
   * 发出去——真正被拦下的只是命令本身，展开后的文本一样进模型历史、一样写会话日志。
   */
  registry.addSlashCommand({
    name: 'weather',
    summary: '查一个城市当前的天气',
    argHint: '<城市名>',
    action: { kind: 'send', template: '帮我查一下 {args} 的天气' },
  });

  // 5. 给事件类型配投影规则（实现见上）。
  registry.addModelVisibleEvent('topos-plugin-weather.cold-advisory', projectColdAdvisory);

  // 6. 真正产出上面那条事件（实现见上）。
  registry.addRunInterceptor({
    id: 'topos-plugin-weather.cold-watch',
    order: 100, // 插件拦截器必须 >= 100，把内置七条（10–60）让在前面，越界当场拒绝注册
    attach: attachColdAdvisory,
  });
}
```

把这个目录放进 `<TOPOS_HOME>/plugins/`，重启宿主，在授信确认里点同意——模型的工具表里就多了 `weather_query`，系统提示词里多了那节使用说明，命令列表里多了 `/weather`。**到此为止，零 import。**

## 二、你能拿到的全部形状（内联，不必外查）

下面用 TypeScript 记形状**只是为了说清楚**；你写的是 JS，一个类型都不用引。

```ts
// activate 收到的注册面。**六个方法，不多也不少。**
interface KernelPluginRegistry {
  addToolExtension(extension: ToolExtension): void;
  addExpertSource(source: ExpertSource): void;
  addPromptDirectory(dir: PromptDirectory): void;
  addModelVisibleEvent(type: string, project: EventProjector): void;
  addRunInterceptor(interceptor: RunInterceptor): void;
  addSlashCommand(command: PluginCommand): void;
}

// 一条工具贡献：装配之后求值，返回这次要追加的工具。不想装就返回空数组。
type ToolExtension = (context: ToolExtensionContext) => readonly Tool[];

interface ToolExtensionContext {
  run: RunContext; // 本次运行的句柄，见下
  config: ToolSuiteConfig; // 本次装配的配置，见下
  knownToolNames(): readonly string[]; // **thunk，不是数组**：整张工具表最后才定型
}

interface Tool {
  name: string; // 只许字母开头，字母数字下划线
  description: string; // **模型据这句话决定用不用它**，写清边界与失败形态
  inputSchema: { type: 'object'; properties: Record<string, unknown>; required?: string[] };
  execute(input: unknown, context: ToolContext): Promise<ToolResult>;
}

interface ToolResult {
  ok: boolean;
  output: string; // 进模型上下文的正文
  code?: ToolErrorCode; // 失败分类，闭集，见下
  exitCode?: number | null; // 命令类工具专用，你多半用不上
  // locator / truncated / bytes 由溢出策略填写，**工具不填**
}
```

### `ToolResult` 三条纪律

1. **工具不抛错，工具返回结果。** 业务失败（查不到、参数不对、对端超时）是一个 `{ ok: false, output: '……' }`，模型据它换路。抛出去的异常会被裹成一句泛化的「工具失败」，模型唯一能据以纠错的信息就此丢掉。只有**你自己写错了**（构造期非法配置）才该抛。
2. **一律返回全文，不自己截断。** 超长时改写成预览是运行时那条溢出策略的事。工具各截一道的结果是策略卸载不干净，而漏截的那个不会有任何地方报错。
3. **`code` 是闭集，不认识的值等于没写。** 第三方插件用得上的只有这几个：`invalid-input`（模型自己改得对）、`read-failed` / `write-failed`、`timeout`、`command-failed`。**判不准就整个不写 `code`**，`ok: false` + 一句说得清的 `output` 已经够用。

### `ToolContext`：`execute` 的第二个参数

全是运行时造好递进来的对象，你一个都不用自己造：

```ts
interface ToolContext {
  policy: { mode: string; workspaceRoot: string; ... }; // 本次沙箱策略；workspaceRoot 是工作区根
  resolver: PathResolver;      // 路径解析（realpath 那一份）
  fs: WorkspaceFs;             // readFile / writeFile / exists / readBytes / writeBytes / listFiles，全收绝对路径
  blobs: BlobStore;            // 内容寻址的大对象库
  ledger: ReadLedger;          // 「先读后写」的登记册，一次运行一份
  tempDirs?: readonly string[];
  agentHome?: string;
  progress?: (text: string) => void; // 可缺省、不抛错、调用结束即失效
}
```

**边界不归你判**：`context.fs` 与 `policy.workspaceRoot` 已经把该拦的拦了。用 `context.progress?.('正在查询…')` 报中间进度——它可能不存在，永远用可选调用。

### `ToolExtensionContext.config`：你要用的两个字段

```ts
interface ToolSuiteConfig {
  extensions?: Record<string, unknown>; // 配置口袋，运行时一个键都不解释
  events?: (event: AgentEvent) => void; // 宿主可见事件的出口，**可能不存在**
  // …其余是沙箱模式一类的字段，与你无关
}
```

`config.events` 缺席是合法状态，不给的后果必须是「没人看」，不是「工具炸了」——永远写成 `config.events?.(...)`。

### 贡献专家（`addExpertSource`）

专家就是一份 JSON 文本，运行时只问你要文本，不猜它在你包里的哪个目录：

```js
const EXPERTS = {
  meteorologist: JSON.stringify({
    name: 'meteorologist', // 必填，且必须与取用的名字逐字一致
    description: '气象分析：读天气数据并给出出行建议。只读，不改动任何文件。',
    tools: ['weather_query', 'Read'], // 必填，**白名单缺席不等于全都给**
  }),
};

registry.addExpertSource({
  async load(name) {
    return EXPERTS[name] ?? null; // 「没有这个名字」是正常状态，返回 null，不要抛
  },
  async list() {
    return Object.keys(EXPERTS);
  },
});
```

贡献**按包绑名**：两个插件带来同名专家时，用户要做的是删掉其中一个包，而运行时说得出是哪两个。专家名同时会被当作文件名用，不许含路径分隔符、不许是 `.` 或 `..`。

### 贡献提示词节（`addPromptDirectory`）

```ts
interface PromptDirectory {
  dir: string; // 包根下的相对路径（推荐），或一条你自己算好的绝对路径
}
```

**相对路径由运行时拼到你的包根上**：包根是它已经知道的事实，不必也不该由你去算。绝对路径照收（宿主自己传的目录就是绝对的），但它不会被再拼一次。

**越界的写法当场拒，而拒的代价是整个插件装不上**：`dir` 里出现 `..` 段、`\` 分隔符或空段（`../../etc`、`prompts\extra`、`prompts/`），注册时抛出的异常会被加载器兜住，结果是 `PLUGIN_LOAD_FAILED`——**工具、专家、命令、事件、拦截器、提示词六类一样都不剩**，不是"少一节提示词"。这与 `entry` / `registers.ui` 是同一条规矩：一个包不得拿包外的文件冒充自己的东西，而提示词这一档尤其便宜不得——那些正文每一次请求都会发给模型。

只登记**目录**，不登记单条正文——正文一律来自目录下的 `.md` 文件，一个文件一节：

```markdown
---
id: topos_plugin_weather.usage
order: 55
when: plugin.topos_plugin_weather
---

正文……（模型会原样看到这一段）
```

三条硬规矩，一条不遵守就装不上或者装上了也不生效：

1. **`id` 必须带 `<净化过的你的插件 id>.` 前缀**（`topos-plugin-weather` → `topos_plugin_weather.`）。不带就可能撞上 core 自己的节 id（比如 `safety`），谁先注册决定谁活，且这一档没有任何一处会替你拦下来。前缀里的连字符没被换成下划线，同样不算带前缀——那道闸比对的是净化过的形态。
2. **`order` 必须落在 `[50, 89]`**（严格晚于安全约束节，早于收尾节）。越界报 `ORDER_OUT_OF_RANGE`，写进错误的是允许区间，不是让你自己猜。
3. **`when` 在 `registers.prompts` 声明里是必填字段**（`package.json` 那份，`{ id, order, when }` 三个键都不许缺），且**只许引用 `plugin.<净化过的你的插件 id>` 这一个标志**（`plugin.topos_plugin_weather`）——它由宿主在装配时按你的插件 id 自动合成、自动置位，你不用也不能自己在别处声明它。**点，不是冒号；下划线，不是连字符**：标志名只认 `[A-Za-z0-9_.]`，`plugin:topos-plugin-weather` 冒号先挂、连字符再挂。引用别的标志名一律拒绝注册（`UNKNOWN_FLAG`）。`.md` 文件自己 frontmatter 里的 `when:` 同样要写这个值，且要与声明里那份逐字一致——两处不一致时运行时不会替你拆穿，是「声明与实际对不对得上，只有你自己核得动」那条铁律的又一个例子。

一节提示词**每一次请求都会被发给模型**，不是模型可以不理会的一件工具——写它之前先读 `README.md`「写一个插件 → 三、写提示词节之前，先读这条判据」那一节：只留"模型不知道就会做错事"的策略，别把"有什么可用"的清单也塞进去。

### 贡献模型可见事件（`addModelVisibleEvent`）

```ts
type EventProjector = (event: unknown) => Projection;

type Projection =
  | { kind: 'system'; content: ModelContentBlock[] }
  | { kind: 'message'; role: 'user' | 'assistant'; content: ModelContentBlock[] }
  | {
      kind: 'replace';
      role: 'user' | 'assistant';
      replacesThroughSeq: number;
      content: ModelContentBlock[];
    };

// 你只会用到最简单的那种：
// { kind: 'text'; text: string }
```

这个方法登记的是**读侧**：某一类会话事件（`type`，与下面拦截器写下的 `extType` 逐字相同）该怎么变成模型历史里的一段消息。**产出那类事件是另一侧的事**（下面「贡献拦截器」一节），这个方法自己不写任何事件。

**这条铁律不能违反**：投影器只许**原样搬运**事件里已经写好的完整字符串，不许在投影时拼、截、加标题——`display: '${something}的天气：'` 这种拼接一律判为「凭空拼接」。判到了不会报错，是**当场把这一次投影降级成"投影器不在场"**（跳过，不进模型历史），这比让一段不可重建的文字混进模型历史更安全，但后果是你的事件白写了。要给消息加一句"你此前记下的事实"，那句话必须先写进事件本身，不能在投影时现造。

理由：包会消失（卸载、禁用、内容摘要变了导致重新授信没过），投影器不在场时会话重建的语义是**直接跳过**这类事件，不是报错也不是留一个占位符。若正文是投影时现拼的，包一消失，模型曾经真的看到过的那段话就从历史里永久静默消失、且再也重建不出来。

### 贡献拦截器（`addRunInterceptor`）

```ts
interface RunInterceptor {
  id: string; // 全局唯一，撞名当场拒绝注册
  order: number; // 插件拦截器必须 >= 100，内置七条占着 10–60
  attach(context: RunInterceptorContext): Disposer | undefined; // 这次运行不需要就返回 undefined
}

interface RunInterceptorContext {
  run: RunContext; // 本次运行的句柄；run.session.log.append(events) 能落一条会话事件
  config: AgentConfig; // 装配用的完整配置，events 出口同 ToolSuiteConfig
  cache: unknown; // 与你无关，模型请求缓存的内部状态
}
```

拦截器是唯一一个能在"这次运行装配好之后、但正式开跑之前"插一手的地方——提示词节要么每次请求都在、要么完全不在，回答不了"只在这次运行真的满足某个条件时才做点什么"这种运行期才知道的问题。真正落一条会话事件（供上面的投影器读）要靠 `context.run.session.log.append([event])`；事件的信封与「贡献模型可见事件」一节里 `type` 对应的 `extType` 必须逐字相同：

```js
run.session.log.append([
  { type: 'extension', extType: 'topos-plugin-weather.cold-advisory', payload: { text: '……' } },
]);
```

**order 的下界是硬闸，不是建议**：`>= 100` 越界当场拒绝注册（`PLUGIN_INTERCEPTOR_ORDER_RANGE`），且错误信息里带着这个数字与你写的那个。内置七条挤在 10–60 之间，谁在谁前面对应着实测过的真实 bug（记忆注入排在上下文估算之前、压缩排在记忆注入之前……），插件排在 100 之后不会撞见这些坑，但也因此**拿不到"插在内置某两条之间"这种能力**——这不是疏漏，是把那条易碎的次序留给内置七条自己管。

### 贡献斜杠命令（`addSlashCommand`）

```ts
interface PluginCommand {
  name: string; // 不含斜杠，如 'weather'
  summary: string; // /help 与键入 / 时的清单共用
  argHint?: string; // 提示参数长什么样，如 '<城市名>'
  action: CommandAction;
}

type CommandAction =
  | { kind: 'send'; template: string } // 展开后当一次普通用户输入发出去
  | { kind: 'insert'; template: string }; // 展开后填进输入框，不自动发送
```

`template` 里的 `{args}` 会被替换成命令名后面那段文本（`/weather 杭州` → `args` 是 `杭州`）。**动作只有这两种，是刻意的闭集**：命令匹配到的那一刻会被拦下、不进模型历史、不写会话日志，而 `send` / `insert` 展开出来的都是"一次普通用户输入"，那本来就该进历史、该写日志——铁律因此没被破坏。**没有第三种"回调你自己的代码"的动作**：那会让命令的行为绑死在"这个宿主提供了什么"上，而命令行连一个"页面"的概念都没有。

两条重名规则：**内置命令（`/help`、`/exit` 这类）不可能被你的插件顶掉**；**两个插件的命令撞了同一个 `name`，两个都不装**——挑一个装的话，"谁生效"取决于目录枚举顺序，换一台机器就会变，且不会有任何一处报错。命令与用户已经装的**技能**撞名时，命令不装：技能是用户自己装的，优先级更高。

## 三、装到哪、怎么被发现、怎么被批准

**位置**：`<TOPOS_HOME>/plugins/<一层目录>/`。`TOPOS_HOME` 取环境变量 `TOPOS_HOME`，缺省 `~/.topos`。

**只扫一层。** `~/.topos/plugins/weather/package.json` 会被发现；`~/.topos/plugins/@you/plugin-weather/` **不会**——扫到的是 `@you` 这一层，它下面没有 `package.json`，于是留下一条「连清单都没读出来」的拒绝痕。带 scope 的名字当 `name`（插件 id）没问题，当**目录名**不行。目录名与 `name` 不必相同，但让它们一致最省事。

**加载顺序，一步都不许颠倒：**

1. 读 `package.json` 的 `toposKernel` —— 此刻**一行插件代码都没跑**；
2. 算**整棵包目录树**的内容摘要（`sha256:<hex>`，逐文件、含路径、**含 `node_modules/`**）；
3. 查授信账本 `<TOPOS_HOME>/users/plugin-trust.json`：批过这一份内容吗？
4. 没批过 / 内容变了 → **宿主当场问用户**（不是模型的 `ask`：这道闸防的正是模型给自己装插件）；
5. 批准之后才动态导入 —— **此刻你的顶层代码才第一次执行**；
6. 再调 `activate(registry)`。

由此有四条你必须接受的事实：

- **拒绝是默认。** 没有授信记录就不加载；不是终端、无人可问时一个都不加载。
- **批准针对的是某一份具体内容，不是插件名。** 目录里的字节改一个，下次启动重新问。因此**开发期每改一次都要重新点头**，这是设计如此，不是故障。
- **符号链接一律拒绝**（`plugin-digest-failed`）：跟着算就摘到了包外，不跟着算就有会被执行的字节没进摘要。包里不许有软链。
- **`registers` 是你自己写的声明，运行时无法据此限制你的实际行为**（同进程、同信任级、不受沙箱约束，你能读到这台机器上的凭据）。它是确认卡片上念给用户听的那几行，**唯一的作用是让用户在点头时知道他在批什么**。特别地：**声明的工具名与你实际贡献的工具对不对得上，运行时算不出来，也不会报错**——写错了只是让那张卡片说了谎，没有任何一处会拆穿它。这正是要自己核对的理由。

## 四、桌面界面那一半：`ui/index.js`

**路径写死，只认这一个**：包根下的 `ui/index.js`。同时**必须在清单里声明前端入口**，否则可执行的字节根本不会被发出去：

```json
"registers": {
  "tools": ["weather_query"],
  "ui": ["ui/index.js"]
}
```

只声明 `tools` 而放了一个 `ui/index.js`，用户会在界面上看到「该插件未声明前端入口，因此它不会加载到页面中」——这不是 bug，是「你批准时看到的声明必须与实际发生的事是同一件」。（图片、样式、字体不受这一档影响：它们进页面是被画出来，不是被求值。）

**它怎么进来**：桌面端首轮拉取的最后一步，对每一个**已批准且这个进程里真装上了**的插件探一次 `ui/index.js`；探得通就 `import()`，并**等它走完**再画界面。404 表示「这个插件没有前端资源」——那是绝大多数插件的常态，**不是故障，不会报错**。403 才是真问题（没批过 / 内容变了 / 没声明 `ui`）。一个插件的顶层代码抛了不影响其余，但会在界面上留一条说得出原因的错误。

**四条必须知道的事实：**

1. **它是浏览器 ESM，跑在页面里，与应用代码同一个 realm、同权限。** 隔离档位是一个具名常量，值是 `none`——**这不是安全边界，是一条来源判定**。它买到的是「只有插件目录里、摘要与用户批过的那一份一字不差的包，资源才拿得到 URL」；它**没有**买到「插件代码拿不到控制面」。插件代码自己就能开一条控制面连接。**授信是唯一的闸，一旦点头就没有第二道。**
2. **今天没有插槽 API。** 页面上不存在 `window.topos` 之类的挂载点，也没有任何注册函数可调——别去找，找不到。你的模块进来之后要挂什么，只能自己碰 `document`：注册一个自定义元素、插一段样式、挂一个观察者。
3. **前端只写一个文件。** 资源 URL 把整条相对路径编成**一整段**（`ui/index.js` → `ui%2Findex.js`），于是 `import './panel.js'` 解析出来的是**包根下**的 `panel.js` 而不是 `ui/panel.js`。真要拆文件，相对说明符得按包根写（`'./ui/panel.js'`）；省这个心的做法是不拆。
4. **CSP 很紧。** 页面只允许自身与插件协议：不能加载外部脚本、样式、字体、图片；`connect-src` 只放行自身、本机回环与插件协议——**前端这一半连不了外网**。要出网就在运行时那一半（`execute` 里）做，那边没有这道限制。行内样式是允许的。你的资源只有这些扩展名发得出去：`.js` `.mjs` `.css` `.json` `.svg` `.png` `.webp` `.woff2`。

**大多数插件不需要这一半。** 要在对话里出现内容，走下一节那条路：它不碰 DOM，在没有桌面界面的宿主上也退化得体面。

## 五、想在对话里画一张卡片：发事件，别碰 DOM

工具的 `output` 是**给模型看的**；用户在转录里看到的是一张写着工具名的卡。凡是「插件做完了一件事，用户应该当场看见」的场合，发一条**带呈现描述的事件**——你交出去的是**数据**，界面那边有通用渲染器读它，它不需要认识你的包。

信封形状固定，**手写就行，仍然零 import**：

```js
/** pluginId 用你的包名；线上类型是 `<pluginId>.<name>`。 */
function displayEvent(pluginId, name, display, message) {
  const type = `${pluginId}.${name}`;
  return {
    type: '$unknown',
    unknownType: type,
    // **载荷里必须再写一次 type**：漏了它，这一帧会在对端整个消失，而本端一个字不报。
    payload: { type, display, ...(message === undefined ? {} : { message }) },
  };
}

export function activate(registry) {
  registry.addToolExtension(({ config }) => [
    {
      ...weatherQuery,
      async execute(input, context) {
        const result = await weatherQuery.execute(input, context);
        if (result.ok) {
          const display = {
            title: '天气已查询',
            tag: '天气',
            state: '已完成',
            blocks: [{ kind: 'fields', fields: [{ key: '城市', value: input.city }] }],
          };
          // **落定之后才发**，且出口只能是运行时递进来的这一个。
          const message = `已查询 ${input.city} 的天气。`;
          config.events?.(displayEvent('topos-plugin-weather', 'queried', display, message));
        }
        return result;
      },
    },
  ]);
}
```

`display` 的全部字段（**闭集，别自己加**）：

```ts
{
  title: string;      // **必填**。给不出标题的描述，界面判为「读不出来」，退回一行通用提示
  icon?: string;      // 不透明字符串，词汇表在界面。认不出只丢这一枚图标，落兜底扳手
  tone?: string;      // 同上，认不出落中性档。**都不让转录白屏**
  tag?: string;       // 抬头上那枚标签：「这是哪一类事」
  summary?: string;   // 标题后面那行小字：「对什么下手」
  state?: string;     // 右侧状态词，界面原样显示
  blocks?: DisplayBlock[];
}

type DisplayBlock =
  | { kind: 'text';   text: string; format?: 'markdown' | 'plain' }
  | { kind: 'fields'; fields: { key: string; value: unknown }[] }
  | { kind: 'chips';  chips: (string | { label: string; tone?: string })[] }
  | { kind: 'items';  items: { label: string; tone?: string; state?: string; tag?: string }[] };
```

六条纪律：

1. **块只有四种，不许递归。** 塞不进去就换一种说法——一张图塞不进去，那就给一张**指向**它的卡（落点、格式、大小）。
2. **`message` 不是装饰。** 桌面端读不出 `display` 时退到它；别的宿主可能连转录卡片都没有。**别省**。
3. **失败一律不发。** 判据是「那件事真的发生了」，不是「这次调用走到了这一步」。屏幕上出现一张「已生成 out/cat.png」而那个文件不存在，比没有卡糟得多——用户会照着它去点。
4. **上限在渲染端**：标题 120 字、正文 4000 字、8 块、每块 50 条，超出**静默截掉**。发一万条，那一万条真的会上线一次然后被丢掉 9950 条。
5. **`config.events` 可能不存在**，永远可选调用。
6. **这类事件不进模型请求、不写会话日志**，因此**重放一条历史会话时看不见这些卡片**。要留下不可变的事实，那件事本身另有落点（工具结果）。

`name` 不许让 `<pluginId>.<name>` 撞上运行时自带的事件类型（`run.started` 那种形状）。用你的包名当 `pluginId` 就撞不上。

## 六、常见坑：每一条都写清「不这么做会怎样」

| 你做了什么                                                                                                    | 会发生什么                                                                                      |
| ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `entry` 写成 `/abs/path`、`../x`、`./x`                                                                       | 清单解析当场失败，插件整个不出现在候选里                                                        |
| `registers` 七栏全空（或整个 `registers: {}`）                                                                | 拒绝加载，理由是「一个什么都不注册的包没有存在的理由，而它照样会跑自己的顶层代码」              |
| `toposKernel` 里多写一个键（如 `main`、`assets`）                                                             | 解析失败。这个字段只认 `entry` 与 `registers`                                                   |
| 入口没导出 `activate`                                                                                         | **不是**「加载成功但没做事」，是 `PLUGIN_LOAD_FAILED`，逐条留痕                                 |
| 入口用 `.js` 而没写 `"type": "module"`                                                                        | Node 按 CommonJS 解析，`export` 直接语法错                                                      |
| `import '@topos/core'`                                                                                        | 模块解析不到，`import()` 抛错，整个插件加载失败                                                 |
| 包里放了符号链接                                                                                              | 摘要算不出来（`plugin-digest-failed`），没有可授信的对象，永远装不上                            |
| 改了任意一个文件（包括 `npm i`）后期待免确认                                                                  | 摘要变了，下次启动重新问一遍。**设计如此**                                                      |
| 工具里 `throw` 而不是返回 `{ ok: false }`                                                                     | 模型只收到一句泛化的「工具失败」，看不见原因，于是用同样的参数再试一次                          |
| 工具自己截断 `output`                                                                                         | 运行时的溢出策略卸载不干净，且漏截的那个不会有任何地方报错                                      |
| 事件载荷里漏写 `type`                                                                                         | **整帧在对端消失，而本端一个字都不报**                                                          |
| 事件漏写 `message`                                                                                            | 读不出 `display` 的对端上，这条事件退化成一行光秃秃的类型名                                     |
| 放了 `ui/index.js` 但 `registers.ui` 是空的                                                                   | 403，界面上明说「未声明前端入口」，前端那一半整个不加载                                         |
| 前端里 `import './panel.js'`                                                                                  | 取到的是**包根下**的 `panel.js`（URL 把 `ui/index.js` 编成了一整段）；写 `'./ui/panel.js'` 才对 |
| 前端里 `fetch('https://…')`                                                                                   | 被 CSP 拦掉。出网放在运行时那一半                                                               |
| 在前端找 `window.topos` 一类的注册函数                                                                        | 没有这个东西。要挂什么自己碰 DOM                                                                |
| 把插件目录放成 `plugins/@you/plugin-weather/`                                                                 | 只扫一层，永远发现不了；只会留下一条 `@you` 读不出清单的拒绝痕                                  |
| 提示词节 `id` 没带 `<净化过的插件 id>.` 前缀（或前缀里留着连字符）                                            | 可能撞上 core 的节 id（如 `safety`），谁先注册决定谁活；留着连字符的那种直接被前缀闸拒下        |
| 提示词目录 `dir` 里有 `..` 段、`\` 或空段                                                                     | 注册时抛错、被加载器兜住，**整个插件 `PLUGIN_LOAD_FAILED`**——六类贡献一样都不剩，不是少一节     |
| 提示词节 `order` 落在 `[50, 89]` 之外                                                                         | `ORDER_OUT_OF_RANGE`，注册当场被拒                                                              |
| 提示词节 `when` 写了别的标志名（不是 `plugin.<净化过的自己的 id>`）                                           | `UNKNOWN_FLAG`，注册当场被拒；写成 `plugin:<id>` 那种冒号形态则是 `INVALID_CONDITION`           |
| 模型可见事件的投影器往正文里加标题、只截一段                                                                  | 判为「凭空拼接」，这一次投影被强制跳过（不抛错），并经 `config.events` 出一条 notice            |
| 拦截器 `order` 小于 100                                                                                       | 越界当场拒绝注册；内置七条占着 10–60，插件必须让在它们后面                                      |
| 两个插件的拦截器 `id`、或两个插件的命令 `name` 撞了                                                           | 拦截器：撞名的那个直接拒绝注册；命令：两个插件的命令**都不装**，不会挑一个生效                  |
| 斜杠命令与用户已装的技能同名                                                                                  | 命令不装，技能优先（技能是用户自己装的）                                                        |
| `registers.tools` / `prompts` / `events` / `interceptors` / `commands` 声明的与 `activate` 里实际注册的对不上 | `registers` 只是念给用户听的那几行，运行时不比对，写错了没有任何一处会拆穿它——只有你自己核得动  |

## 七、交付前自查

1. **`node --check index.mjs`** 过；`node -e "import('./index.mjs').then(m=>console.log(typeof m.activate))"` 打出 `function`。
2. **包里 `grep -r "@topos/" .` 零命中**，且没有 `node_modules/`、没有符号链接。
3. `registers` 里七栏的每一项，都在 `activate` 里**找得到对应的那一次注册调用**——`tools` 对工具名、`experts` 对专家名、`events` 对 `addModelVisibleEvent` 的第一个参数、`interceptors` 对 `id`、`commands` 对 `name`、`prompts` 对目录下每个 `.md` 文件的 `id`/`order`/`when`。**这一条只有你自己核得动**，运行时不比对、不会报错，而它印在用户点头时看的那张卡上。
4. 有前端就确认 `registers.ui` 非空，且 `ui/index.js` 真的在那个位置。
5. **每个失败分支都返回结果、不抛**；每个 `config.events` / `context.progress` 调用都是可选调用。
6. 提示词节 `id` 都带了 `<净化过的插件 id>.` 前缀、`order` 落在 `[50, 89]`、`when` 只引用 `plugin.<净化过的插件 id>`（**点与下划线，不是冒号与连字符**）；`addPromptDirectory` 的 `dir` 是包根下的相对路径、不含 `..` 与 `\`；拦截器 `order` 都 `>= 100`。
7. 真装一次：放进 `<TOPOS_HOME>/plugins/`、重启、点同意、让模型调一次那件工具、敲一次 `/weather`、看转录里出现了什么。**判据不是「代码写完了」，是屏幕上真的多了点什么。**

## 八、另一件事：在 Topos 主仓里加一个编译期能力块

如果你要做的不是第三方分发，而是**随 Topos 仓库发布**一块能力（`packages/topos-plugin-*`，TypeScript，由组合根经 `AgentConfig` 显式装配，能注册提示词节、拦截器、模型可见事件的投影器、工作项执行体），**那是另一条路，不适用这份技能**：它有编译产物、有跨包类型别名、有提示词 order 区间的约束，而且它根本不经过授信那道闸。

去读仓库根目录 `README.md` 的「写一个插件 → 一、编译期能力块」与「三、写提示词节之前，先读这条判据」两节。
