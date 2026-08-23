# 设计

## 一、注册面从两个方法扩到六个

```ts
interface KernelPluginRegistry {
  // 今天就有的两个，一个字不动
  addToolExtension(extension: ToolExtension): void;
  addExpertSource(source: ExpertSource): void;
  // 本轮新增四个
  addPromptDirectory(dir: PromptDirectory): void;
  addModelVisibleEvent(type: string, project: EventProjector): void;
  addRunInterceptor(interceptor: RunInterceptor): void;
  addSlashCommand(command: PluginCommand): void;
}
```

**没有 `addWorkExecutor`**，理由见 proposal「注册面」一节：`WorkExecutor` 住在
`@topos/plugin-work`，core 的 `extension/index.ts:132` 已经明确把它请出去过一次。

**为什么是收在注册面上，而不是让插件去 import 那两张全局表**：`@topos/core/extension`
的 `registerModelVisibleEvent` / `registerRunInterceptor` 是**进程级**的，而三方插件
`import '@topos/core'` 在物理上就走不通——它是从 `<TOPOS_HOME>/plugins/<目录>/` 被动态
导入的，Node 从那个目录往上找 `node_modules`，那条解析链上没有运行时。所以通道只能是
"运行时递进来的这一个对象"。这也顺带解决了摘除问题：**插件被禁用/卸载时，这一批注册
要能整体撤掉**，而由注册面代管就天然拿得到那批 `Disposer`。

**注册面内部仍然调那两张全局表**，不自己另存一份数组。理由是 `plugin/loader.ts` 的
`reportUndeclared` 按注册前后的**全局表快照差集**报 `PLUGIN_UNDECLARED`（"注册了它未曾
声明的内容"）。注册面自己攒数组的话，差集恒为空，那条声当场哑掉——而 `events` /
`interceptors` 两栏恰恰是本轮才第一次真正可用。tasks 里有一条用例守这个对账。

> **顺手改一处过时注释**：`composition/kernel-plugins.ts:53-63` 写着「插件自己 `import`
> 那个入口就能注册」，与 `create-topos-plugin/SKILL.md`（第 23 / 48 / 314 行）
> 「`import '@topos/core'` → 模块解析不到，整个插件加载失败」**直接矛盾**。它今天就在误导人。

## 二、第三方投影器的约束：判据用 `fabricatedStrings`，且在注册时强制

铁律的原话：**「投影不得凭空拼接——包裹文本必须写在事件里，不能在投影时拼上去。」**

第三方进来之后这条的失败形态变质了：**包会消失**（卸载、禁用、或目录里改了一个字节
导致摘要没通过授信）。而投影器不在场时，`session/derive.ts` 的行为是——

```
记账事件（`session.*`）与**没有登记投影规则的扩展事件**都被直接跳过
```

——**直接跳过，不是走逃生舱**。（`$unknown` 那个逃生舱在 `protocol/codec.ts`，管的是
agent 事件/请求的**帧级**解码，与"会话事件 → 模型历史"的投影没有关系。）所以若正文是
投影时拼出来的，包一消失，那段模型真的看见过的正文就从模型历史里**整段静默消失**，
且永久重建不出来。

### 判据：`fabricatedStrings`，不自己发明

`session/model-visible.ts:183` 的 `fabricatedStrings(event, projection)` 就是本仓的机检
判据，经 `extension/index.ts:83` 转出，注释写明转出的理由是「那就至少让它们守的是**同一份
判据**，而不是各自抄一遍然后慢慢分叉」。memory / context / work 三个包的用例已经在用它：

```ts
expect(fabricatedStrings(SAMPLE, projectMemoryInjected(SAMPLE))).toEqual([]);
```

它做的是**完整字符串的集合成员判定**：投影产物里除 `kind` 外每个字符串，都必须在事件的
字符串叶子里出现过。

**由此推翻本文档早先的一句话**：原先写"投影器只许做格式化（选段、排版、加标题）"——
**选段与加标题在 `fabricatedStrings` 下一律判为凭空拼接**。正确的说法是：投影器只许
**选取与重排事件里已有的完整字符串**。要加标题，标题得写在事件里。

### 强制点：注册时包一层，否则这是劝告不是约束

`fabricatedStrings` 是**测试助手，而第三方的用例我们不跑**。所以 `addModelVisibleEvent`
收下投影器时**包一层**：调完投影器当场跑一次 `fabricatedStrings`，非空则**这一次投影
按"投影器不在场"处理**（即跳过），并经 `config.events` 发一条 notice 说清是哪个插件的
哪条事件。

选"降级 + 出声"而不是"抛错"：抛错会让一个第三方投影器的 bug 打死整次会话重建，而重建
是排障时最后的手段。选"跳过"而不是"照投"：照投等于让不可重建的正文进模型历史，那正是
这条约束要防的事。

## 三、斜杠命令：core 只收声明，分派留在宿主

`repl/commands.ts:1` 那条铁律有两半，两半都要保住：

1. 匹配到的命令**在发出去之前就被拦下**，既不进模型历史，也不写会话日志；
2. 匹配不上的斜杠输入**不许被静默吞掉**（按普通输入发出去，并明说被当成了什么）。

```ts
interface PluginCommand {
  readonly name: string; // 不含斜杠
  readonly summary: string; // /help 与键入 / 时的清单共用
  readonly argHint?: string;
  readonly action: CommandAction;
}

type CommandAction =
  | { kind: 'send'; template: string } // 展开后当成一次普通用户输入发出去
  | { kind: 'insert'; template: string }; // 填进输入框，不发送
```

`template` 里 `{args}` 被替换成命令后面那段文本。两条动作最终产生的都是"用户输入"，
那本来就该进模型历史、该写会话日志，铁律的两个"不"因此不受影响（被拦下的是命令本身，
发出去的是它展开的文本）。**不加第三条动作**（如"打开某个页面"）：那会把命令绑死在
"这个宿主有哪些页面"上，而命令行根本没有页面。

**重名规则**，两条，理由都不是洁癖：

- **内置命令不可被覆盖。** `/help`、`/exit` 被插件顶掉，是一个用户自己救不回来的状态。
- **两个插件撞名，两个都不装。** 挑一个装等于让"哪个生效"取决于目录枚举顺序，它会在
  换一台机器之后变，且不会有任何一处报错。

### 落地：命令行有三处硬编码默认参数，且 `send` 今天无处落地

```
repl/commands.ts:81   for (const line of commandListing()) {   // help.run 内部，无参
repl/loop.ts:128      const input = resolveInput(line);        // 无参
repl/loop.ts:133      for (const each of commandListing()) {   // 无参
```

只喂**调用点**是不够的：`help.run` 拿不到合成表，`/help` 会列不出插件命令，**而且不会有
任何一处报错**。因此：删掉那三个默认参数（漏接变编译错误），并把命令表放进 `SlashContext`。

`SlashOutcome` 是闭集 `'handled' | 'exit'`，而 `loop.ts:139` 拿到 command 就无条件
`continue`——**一条 `send` 命令什么都不会发生**。要落地，让 `resolveInput` 直接把 `send`
展开成 `plain` 输入（这样它天然走完既有的发送路径，`SlashOutcome` 一个字不用改），
`insert` 则加一支由界面层处理。

### 桌面端：`/` 的命名空间早被占着，且拦截通道要从零造

`topos-app/src/slash.ts:36` 的 `skillCapsuleOf` 把**未注册**的斜杠输入判成技能，
`UserMessage.tsx` 据它把历史里的 `/x …` 渲染成技能芯片；`slash-picker.ts` 的
`SlashPickKind` 是 `'skill' | 'summon-expert' | 'summon-team' | 'expert' | 'team'` 闭集。
两条后果：

- 插件命令与技能**同名会互相吞**，而 §3 那两条重名裁决不覆盖这一类。需要第三条：
  **插件命令与技能撞名时，命令不装**（技能是用户自己装的，优先级更高）。
- app 在**提交路径上今天根本不调 `resolveSlash`**，所以"拦下命令、不发给模型"这条通道
  在桌面端要新造，且 `SLASH_COMMANDS` 一旦非空，`skillCapsuleOf` 对**历史消息**的判定
  就变了——同一条历史在装/不装某插件时会渲染成两样。历史渲染必须与当时的命令表无关：
  按"未注册即技能"的老规矩渲染历史，只在**输入时**查合成表。

## 四、清单栏位：新开放的每一类都要能被念出来

`KERNEL_REGISTER_KEYS` 五栏 → 七栏：

| 栏位           | 对应注册方法           | 确认卡上念什么                         |
| -------------- | ---------------------- | -------------------------------------- |
| `tools`        | `addToolExtension`     | 工具名（今天就有）                     |
| `experts`      | `addExpertSource`      | 专家名（今天就有）                     |
| `events`       | `addModelVisibleEvent` | 事件类型（今天有栏、无兑现）           |
| `interceptors` | `addRunInterceptor`    | 拦截器 id **与 order**                 |
| `ui`           | 前端资源               | 前端入口（今天就有）                   |
| `prompts`      | `addPromptDirectory`   | 节的 id、**相对位置**、以及它的 `when` |
| `commands`     | `addSlashCommand`      | 命令名                                 |

`prompts` 与 `interceptors` 两栏要念出位置，理由相同：它们比加一件工具危险得多——一件
工具模型可以不调，而一节提示词**每一次请求都在里面**，一个拦截器**改写每一条进模型的
消息**。

**但不要念裸数字。** 屏幕上出现一行 `wiki-guide: 58` 对用户等于没说。念**相对位置**
（「排在安全约束之后」），数字留给日志。

**声明与实际对不对得上，运行时算不出来**（这条今天就成立）。本轮不改变这一点：
`registers` 仍然是"念给用户听的那几行"，不是沙箱。

## 五、提示词节：区间闸只是两道闸中的一道

> 本节原先写着「不必新建任何约束……一行新代码都不用为它写」。**那是错的**，
> 漏了 flags 这一道，而它是 fail-closed 的。

**已经建好的那道**：`prompt/section.ts` 有插件专用 order 区间 `PLUGIN_ORDER_RANGE =
{min:50, max:89}`；越界报 **`ORDER_OUT_OF_RANGE`**（`assertOrderAllowed`）——
注意不是 `INVALID_PLUGIN_RANGE`，后者管的是**区间配置本身非法**，两回事。
另有 `MISSING_SECTION_ORIGIN`，注释写明它防的是「把一个插件的 prompts 目录当普通
`promptDirs` 传进去、忘了标 origin，它的正文就能落到 order 0–39——包括安全约束节之前，
且没有任何一处报错」。

**没建的那道：标志（flags）。**

- `prompt/section.ts` 对 `when` 引用未声明标志抛 `UNKNOWN_FLAG`；`prompt-flags.ts:7`
  写着「未声明即抛……**因此组合根必须产出一份**」。
- 仓内十份插件节**全部**带 `when:`，标志由组合根供给（`host/run-wiring.ts` 的
  `promptFlagsOf`、`cli/commands/runtime.ts`），每个插件包导出一个 `xxxPromptFlags(...)`。
- 三方插件是**运行时**动态导入的，组合根在装配那一刻**不可能知道**它的标志名。

于是第三方目录只有两种下场，两种都是故障：带 `when` → `UNKNOWN_FLAG` → **整次装配失败**
（一个第三方目录能把整次运行打死）；不带 `when` → **无条件注入**，且插件被禁用时那一节
没有任何办法退场，与 `topos-prompt-sections` 的「装了才有、没装就没有」直接冲突。

**做法**：注册面为每个插件 id 合成一个标志，并要求两个组合根把它合并进
`promptContext.flags`；`prompts` 栏除 id/order 外还要认 `when`，且**`when` 只许引用本插件
那个合成标志**，引用别的即拒。

### 标志怎么起名——`plugin:<id>` 用不了，这条本文档早先写错了

`prompt/section.ts` 的 `FLAG_CONDITION` 是 `/^(!?)([A-Za-z_][A-Za-z0-9_.]*)$/`：
**只认字母、数字、下划线、点**。而插件 id 是 npm 包名——`topos-plugin-weather` 带连字符，
`@acme/thing` 还带 `@` 与 `/`。所以 `plugin:<id>` 对**任何一个真实插件 id** 都会当场
`INVALID_CONDITION`：冒号先挂，连字符再挂。

**不改那条正则**：它是 core 自己的节也在用的共享解析器，为第三方放宽它，等于让一条
本来只影响插件的需求去动所有节的语法。

**改命名法**：标志是 `plugin.` + 净化过的 id。净化两步：把 id 里每一个不在
`[A-Za-z0-9_]` 里的字符换成 `_`，**再把开头那些换出来的 `_` 丢掉**。

| 插件 id                | 净化结果               | 合成标志                      | 节 id 前缀              |
| ---------------------- | ---------------------- | ----------------------------- | ----------------------- |
| `topos-plugin-weather` | `topos_plugin_weather` | `plugin.topos_plugin_weather` | `topos_plugin_weather.` |
| `@acme/thing`          | `acme_thing`           | `plugin.acme_thing`           | `acme_thing.`           |
| `@1acme/2thing`        | `1acme_2thing`         | `plugin.1acme_2thing`         | `1acme_2thing.`         |

**第二步不是洁癖，它是第二条正则逼出来的。** 同一个净化结果喂两个地方，而两处的
首字符规则不一样：标志走 `plugin.<净化>`，判据是 `FLAG_CONDITION` 的 `[A-Za-z_]`；
节 id 走 `<净化>.<节名>`，判据是 `ID` 的 `/^[A-Za-z0-9][A-Za-z0-9._-]*$/`——**不许
下划线**。本文档早先只核对了前一条，于是 `@acme/thing → _acme_thing` 在标志那一侧
一路绿灯、在节 id 那一侧对**任何** id 都是死路（详见本节末尾）。第三行说明数字开头
也是合法的：它过不了 `FLAG_CONDITION` 的首字符，但标志的首字符是 `plugin.` 的 `p`。

**必须是可预测的**：这个标志要由插件作者亲手写进自己的 `when:`，所以不能带哈希、
不能带序号——作者算不出来的名字等于没有名字。

**净化完一个字母数字都不剩的 id 当场拒**（`@/`、`___` 这类纯符号 id，抛
`INVALID_PLUGIN_ID`）。不能静默返回空串：空前缀是 `.`、合成标志是 `plugin.`，
而后者会被所有此类插件共用——那等于这道闸不存在，且不存在得毫无声息。

**代价是可能撞车，第二步把这个代价放大了**：从前 `@acme/thing` 独占 `_acme_thing`，
如今它与 `acme-thing`、`acme_thing`、`_acme_thing` 挤进同一格 `acme_thing`。处置与斜杠
命令那条同源、且**不变**——**撞车的几个插件，它们的提示词节一个都不装**，并说清是
哪几个（落在组合根：`topos-cli` / `topos-host` 的 `promptContributionsOf`）。挑一个装
等于让"谁生效"取决于目录枚举顺序。撞车罕见，而它的失败形态（一个插件被禁用时另一个
插件的提示词节跟着消失）**没有任何一处会报错**，所以宁可当场拒。

**另外三条失败路径，本节原先一条都没裁：**

1. **目录读不动是 fail-closed 的**：`loadPromptSections` 注释明写「目录不存在时端口会抛错，
   此处不兜底」，而它在 `openWorkspaceContext` 内部。插件递一个拼错的路径 → 用户此后
   **打开任何工作区都失败**，且报错与"是哪个插件"之间没有连线。`addPromptDirectory`
   必须在注册那一刻就把路径验掉，并把插件 id 写进错误。
2. **节 id 撞车直接抛** `DUPLICATE_SECTION_ID`。第三方节撞了 core 的 id（比如 `safety`），
   谁先注册决定谁死。**规则：插件节 id 强制带 `<插件 id>.` 前缀**，不带即拒。
3. **第二轮装配对已开工作区不生效**：桌面端支持二次批准插件（`host/kernel-plugins.ts` 的
   `alreadyLoaded`），工具与专家累进 `state` 下次运行生效，而 `promptDirs` 在工作区打开
   那一刻就定死了。第二轮批准的插件，它的提示词节对已开工作区**永远不生效，且不报错**。
   本轮的处置：**明说**（在插件页告知"该插件的提示词将在下次打开工作区后生效"），
   不假装它已经生效了。

### 前缀闸装在哪：仓内能力块与三方插件在这道闸上必须分开

上面第 2 条（"插件节 id 强制带 `<插件 id>.` 前缀"）第一次落地时装在
`createPromptRegistry().register()` 里（`assertSectionIdAllowed`）。**那条路三方插件不走。**
三方递的是一个**目录**（`KernelPluginRegistry.addPromptDirectory`），目录里的节走
`watch.ts` 的 `loadDirectory → loadPromptSections`，那条路上一节都不经过注册表
（`createPromptSource().sections()` 是 `[...fileSections(), ...registry.sections()]`，
两条并列）。于是这道闸两头都有代码、两头都有用例，而它要拦的那一拨一次都没经过它。

**但不能一刀切地补在 `loadDirectory` 上。** 仓内十一个能力块贡献的也是目录，`origin`
也是 `{ kind: 'plugin' }`（`workPromptDir()` 一类，那个 `origin` 是区间闸逼出来的、必须
是 plugin），而它们的节叫 `work` / `approval` / `memory` / `skills` / `artifacts` /
`workflow` / `subagent` / `team` / `team-admin` / `context`——**一个都不带前缀**。判在
`origin.kind === 'plugin'` 上，这十份当场全灭，而失败形态是用户的系统提示词里少掉工作项、
记忆、审批那几节，且模型不会说自己少看了什么。

**裁决：区别是真实的，按"编译期 vs 运行时"分，并把它写在类型上。**

|               | 仓内十一个能力块                 | 三方内核插件                                    |
| ------------- | -------------------------------- | ----------------------------------------------- |
| 什么时候进来  | **编译期**，随仓发布             | **运行时**，从 `<TOPOS_HOME>/plugins/` 动态导入 |
| 谁审过它的 id | 评审过，写的时候就与 core 协调过 | **没有人**                                      |
| 撞 `safety`   | 不会——它就该叫 `work`            | 想叫就叫                                        |

这正是**授信那道闸**区分的同一件事：需要用户逐个批准的是后一拨，不是前一拨。前缀闸的
覆盖面必须与授信闸对齐，否则它要么放过真正的风险面，要么打死一批本来就可信的东西。

**落地形状**：`PromptDirectory` 加一个**可选**字段 `thirdParty?: boolean`；
`loadDirectory` 的判据是 **`entry.thirdParty === true` 才跑 `assertSectionIdAllowed`**，
其余一律只跑 `assertOrderAllowed`（order 区间对**所有** plugin 来源照旧无差别地管——
"不许插到安全约束节之前"与"谁写的"无关，那条不分家）。

三条约束缺一不可：

- **必须可选，且缺省是放宽的那一侧**。十一个能力块的 `xxxPromptDir()` 一个都不改、宿主
  自己那几个目录也不改，是这次改动能做到外科手术式的全部原因。
- **必须由 `pluginPromptDirectory` 一律改写着打上**，与 `origin` 同一套手法而不是"校验
  插件写对没有"：插件自称"我不是三方"正好豁免掉这道闸，那等于把闸的开关交给被拦的一方。
- **十一份内置节不改名**。改不改名是另一条裁决，与这道闸装在哪无关；本轮不碰。

### 那条死路（已修）：`@scope/name` 从前一节提示词都发不出来

`sanitizePluginId('@acme/thing')` 从前是 `_acme_thing`，于是它唯一合法的前缀是
`_acme_thing.`——而 md 里节 id 的正则 `/^[A-Za-z0-9][A-Za-z0-9._-]*$/` **首字符不许是
下划线**。两条规矩合起来，一个 `@scope/name` 形态的三方插件**从目录那条路一节提示词都
发不出来**，报 `INVALID_ID`。目录那条路恰好是三方唯一在用的（`register()` 不经过 md
解析，所以那一侧从没露馅），而 npm 上带作用域的包名极其常见。

**裁决：改净化，不改 id 正则。** 那条正则是所有节（含 core 自己的）共用的语法，为一条
只影响插件的需求去放宽它，代价面大得多。形状就是上面那张表里的第二步——丢掉开头那些
被换成 `_` 的字符，产出保证以字母或数字开头，两条正则同时过。

钉住它的用例三处，缺一不可：`test/prompt/section.test.ts` 把**两条正则各钉一遍**
（只钉标志那一条正是从前漏掉这件事的原因）并钉住空产出的处置；
`test/prompt/watch.test.ts` 与 `test/composition/kernel-plugin-contrib.test.ts` 各有一条
`@scope/name` 的**端到端**用例——从注册面到装配走完整条路，节真的装得上。

**已知欠账**：`topos-cli/src/commands/runtime-plugins.ts` 与
`topos-host/src/kernel-plugins.ts` 各有一份 `pluginPromptFlagOf` 影子实现（core 那份今天
不在转出面上，宿主引不到），它们仍是旧的一步净化，**已与本裁决分叉**。转出面一开，
两处都要换成引用 `pluginPromptFlag` 并把影子删掉。

## 六、拦截器：order 也要有区间

`composition/interceptors.ts` 的 `RUN_INTERCEPTOR_ORDERS` 是一张公示表
（`output-collector` 10 · `spill` 20 · `context-compaction` 25 · `work-injection` 30 ·
`memory-injection` 40 · `subagent-inbox` 50 · `context-pressure` 60），文件头写着这张表的
存在理由正是一个真实 bug：「记忆注入排在上下文估算之后 → 压缩晚触发一整步」。
而 `registerRunInterceptor` **只查重名，不查 order**。

第三方写 `order: 26` 插在压缩与工作项注入之间、或 `order: 0` 抢在 output-collector 之前，
没有任何一处报错。**做法**：给插件拦截器划一个区间（`>= 100`），越界即拒。

## 七、摘除：插件不在场时，这几类要能整体退场

- 工具、专家、提示词节、命令：**直接消失**，与它从来没装过一样。
- 模型可见事件投影器：消失，历史事件按 `derive.ts` 的既有语义**被跳过**。
  **正文不会因此丢失**——它仍在会话日志里（§2 的约束保证正文写在事件中），
  只是不再进模型历史。这与"重放时那段话消失了"是同一件事，因此**插件页要说清**：
  移除一个贡献过模型可见事件的插件，会改变历史会话的重放结果。
- 拦截器：消失。**已经发生的注入不会被追溯撤销**，那是历史事实，日志里记着。

## 八、退役清单（Wire 阶段要删掉的东西）

- `create-topos-plugin/SKILL.md` 第 93 行「**只有这两个方法**，没有第三个」——本轮之后
  是假的，连同示例插件一起改。
- `composition/kernel-plugins.ts:53-63` 那段「插件自己 import 那个入口就能注册」的注释。
- `repl/commands.ts:81`、`repl/loop.ts:128`、`repl/loop.ts:133` 三处默认参数。
- `topos-app/src/slash.ts:7` 那个空数组（连同"这里永远为空"的隐含假设）。
- `@topos/plugin-wiki` 内置的那条 `/wiki`（见那份 change 的 tasks 6.2）。
