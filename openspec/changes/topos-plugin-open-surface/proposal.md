# 三方插件拿到编译期那张注册面，外加一条斜杠命令通道

## 为什么

今天这个仓里有**两种插件**，而它们能做的事差着一个数量级：

- **仓内编译期能力块**（`packages/topos-plugin-*`，十一个）：经 `@topos/core/extension`
  能注册**四类**东西——模型可见事件 + 投影器、运行拦截器、工作项执行体、提示词节
  （这张四类表见 `topos-plugin-surface/proposal.md:30`）。
- **三方 `.mjs` 插件**（`<TOPOS_HOME>/plugins/<目录>/`）：`activate(registry)` 收到的
  `KernelPluginRegistry` 上**只有两个方法**——`addToolExtension` 与 `addExpertSource`
  （`composition/kernel-plugins.ts:86`）。

于是一个三方插件**加得了工具，却说不出一句话**：它没有提示词节，模型不知道该在什么时候
用它那件工具；它没有拦截器，兜不住任何"用户没明说但应该发生"的行为。**这不是安全设计
留下的余量，是没做完。** 证据是清单那一侧早就写好了：`plugin/manifest.ts:129` 的
`KERNEL_REGISTER_KEYS` 是 **`tools` / `events` / `interceptors` / `experts` / `ui` 五栏**
——`events` 与 `interceptors` 两栏躺在那里，用户点头时那张卡片会念给他听，而**第三方够不着
那两张全局表，于是那两栏只能被填成谎话**。（它们并非完全没有消费者：`plugin/loader.ts`
的 `reportUndeclared` 拿它们做声明/实际的对账。）

第二条口子：**斜杠命令没有任何插件通道，而且两个宿主各写了一份**。命令行那份是
`repl/commands.ts:220` 里写死的七条常量；桌面端那份 `topos-app/src/slash.ts:7` 是
**空数组**。一个插件想让用户"敲一个命令就开始做某件事"，今天要改两个宿主的源码。

## 意图

把编译期那批注册能力开放给三方插件，并新开一类——**斜杠命令**——让它同时成为两个宿主
共用的那一份命令表。

**不放宽授信那道闸**：加载顺序（读清单 → 算整棵目录树摘要 → 查授信账本 → 宿主问用户 →
动态导入 → `activate`）一步不动；新开放的每一类都要有自己的清单栏位，否则用户点头时
那张卡片说不出他在批什么。

## 注册面：两个方法 → **六个**（不是七个）

`addToolExtension` · `addExpertSource` · `addPromptDirectory` · `addModelVisibleEvent` ·
`addRunInterceptor` · `addSlashCommand`。

**工作项执行体不在其中，且不是漏了。** `WorkExecutor` 住在
`@topos/plugin-work/src/executors.ts:180`，而 `@topos/plugin-work` 依赖 `@topos/core`；
core 的 `extension/index.ts:132` 明写「**工作项执行体不在这里了**……留在 core 的扩展面上
等于让 core 认识一个它不再拥有的概念」。把它加回注册面，只有两条路：core 反向依赖
plugin-work（包环），或在 core 里复制一份 `WorkExecutor` 类型（第二个真相来源）。
两条都推翻一条已经写下来的裁决。要给第三方开这一类，正确形状是**宿主把
`@topos/plugin-work` 的执行体注册表递进插件注册面**——那是另一份 change 的事。

## 范围

- `@topos/core` 的 `composition/kernel-plugins.ts`：`KernelPluginRegistry` 两个方法 → 六个。
- `@topos/core` 的 `plugin/manifest.ts`：`KERNEL_REGISTER_KEYS` 五栏 → 七栏
  （加 `prompts` / `commands`）。
- `@topos/core` 新增 `plugin/commands.ts`：命令声明与**闭集动作**。
- `@topos/core` 的 `session/model-visible.ts`：`addModelVisibleEvent` 注册时**包一层**，
  用既有的 `fabricatedStrings` 当场判（见 design §2）。
- `@topos/core` 的提示词标志：为每个插件 id 合成一个标志，两个组合根各并入一次
  （见 design §5——**这一节原先写着"一行新代码都不用写"，那是错的**）。
- `@topos/cli` 的 `repl/commands.ts` 与 `repl/loop.ts`：合成命令表；`SlashOutcome` 加一支。
- `@topos/app` 的 `slash.ts` / `slash-picker.ts` / `SlashPicker.tsx` / `AppComposer.tsx`：
  接上同一张表，并新造"拦下命令、不发给模型"那条通道（今天桌面端**提交路径上根本不调
  `resolveSlash`**）。
- `@topos/host` 与 `@topos/cli` 两个组合根：把插件贡献的命令与标志递给各自的界面层。
- `packages/topos-plugin-skill/assets/skills/create-topos-plugin/SKILL.md`：这份技能正文
  逐字写着"注册面**只有这两个方法，没有第三个**"，本轮之后它就是假的；**且它附带的示例
  插件要真的用上新增的四个方法**（否则这批 API 在本仓是零生产者，见 tasks §7）。

## 明确不做

- **不做 `addWorkExecutor`**（理由见上）。
- **命令动作不是"回调插件的一个函数"**，是一个只有两条的闭集（`send` / `insert`）。
  理由见 `design.md` §3：斜杠命令的第一条铁律是"匹配到的输入在发出去之前就被拦下，
  既不进模型历史，也不写会话日志"（`repl/commands.ts:1`）。让第三方代码在那个位置上
  被执行，这两个"不"就都保不住。
- **不动 app 的渲染解耦**。那是 `topos-plugin-surface` 的地盘，本轮只在斜杠命令那一处
  与它相交，接线时以那份提案为准。
