/**
 * 知识库贡献的斜杠命令：**`/wiki <资料或想法>`**。
 *
 * ## 为什么这里是一份"声明"，而不是一次 `addSlashCommand`
 *
 * `KernelPluginRegistry.addSlashCommand` 是**三方 `.mjs` 插件**的注册面：那批包在运行期
 * 被 `import()` 进来，注册面是它们唯一能说话的地方。`@topos/plugin-wiki` 不是那种包——
 * 它是仓内的编译期能力块，由组合根直接 `import` 并装配，**根本不经过那条路**。
 * 硬凑一个 `addSlashCommand` 的写法要么得给本包编一个假的插件目录，要么得让组合根
 * 反过来去调一个注册面——两条都是为了让字面对上而把结构弄拧。
 *
 * 真正的接缝在**再下游一层**：`resolvePluginCommands` 吃的是 `PluginCommandSource[]`
 * （`{ pluginId, commands }`），而三方插件那份也只是被两个组合根**转成**这个形状之后
 * 才喂进去的（命令行的 `pluginCommandSourcesOf`、桌面端的 `sourcesOf`）。所以本包
 * 交出的就是同一个形状的一份来源，与三方那份并排进同一张表、过同一套撞名裁决
 * （撞上三方同名命令时两边都不装，那正是那条裁决要买的东西）。
 *
 * ## 校验、展开、裁决一个都不在这里
 *
 * 本文件只有声明。`{args}` 怎么代入、名字合不合法、撞名算谁的，**全部走 core 的那份
 * 实现**（`@topos/core/plugin-commands`）。本包不许出现第二份 `expandCommandTemplate`：
 * 两份实现必然分叉，而分叉的现象是同一条命令在命令行与桌面端展开成两段不同的文本，
 * 且没有任何一处会红。
 *
 * ## 走窄入口 `@topos/core/plugin-commands`
 *
 * 与 `@topos/cli` 的 `repl/commands.ts`、`topos-app` 的 `slash.ts` 同一条：根入口
 * 一路带出 `loader.ts` / `trust.ts` 的读盘路径，而这批声明与读盘毫无关系。
 */
import {
  ARGS_PLACEHOLDER,
  type PluginCommand,
  type PluginCommandSource,
} from '@topos/core/plugin-commands';

import { WIKI_DIR, WIKI_GEN_DIR, WIKI_PLUGIN_ID, WIKI_RAW_DIR, WIKI_SCHEMA_FILE } from './types.js';

/** 不含斜杠的命令名。字母开头、字母数字下划线——与 core 的 `NAME` 同一套规矩。 */
export const WIKI_COMMAND_NAME = 'wiki';

/**
 * 展开出来的那段话。**它同时有两个读者**，因此措辞两头都得站得住：
 *
 *  - **模型**——它得知道这一次是"记录知识"，而不是"帮我看看这段资料写得怎么样"。
 *    三层布局与那条"`raw/` 只增不改"的纪律已经由提示词节（`prompts/54-wiki.md`）
 *    教过了，这里**不重复**，只交代这一次要做什么、做到哪儿；
 *  - **用户**——`send` 展开出来的文本就是他这一轮的输入，会原样出现在转录里
 *    （桌面端的 `slashSubmissionOf`）。所以这里不写任何内部标识：工具名
 *    （`wiki_ingest` 一类）是代码里的键，抛给用户读违反 `rules/user-facing-copy.md`。
 *    写的是路径——那是用户自己打得开的目录，不是内部标识。
 *
 * 路径一律拼常量，不写字面量：布局改名时这段话跟着改，否则它会指向一个不存在的目录，
 * 而没有任何一处会报错。
 */
const RECORD_TEMPLATE = `请将下面这份资料记录进知识库：先阅读 ${WIKI_DIR}/${WIKI_SCHEMA_FILE} 确认这份知识库的约定，再将它原文收录进 ${WIKI_DIR}/${WIKI_RAW_DIR}/，随后更新 ${WIKI_DIR}/${WIKI_GEN_DIR}/ 下的目录与时间线。

${ARGS_PLACEHOLDER}`;

/**
 * 本包贡献的全部命令。**只有一条，而且刻意只有一条。**
 *
 * "查一下知识库里有没有 X"不值得再占一个名字：提示词节里那条查询走法（读目录、
 * 顺着互链走）本来就不需要任何触发词，而多一条命令就多一次与用户自己装的技能撞名的
 * 机会——撞上的后果是这条命令整条不装。
 *
 * 动作是 `send` 不是 `insert`：用户敲 `/wiki 某段话` 是要把那段话**存进去**，
 * 不是要先回到输入框里编辑它。`insert` 在这里的现象是那段话停在输入框里、再也没落盘，
 * 而不会有任何一处报错。
 */
export const WIKI_COMMANDS: readonly PluginCommand[] = Object.freeze([
  Object.freeze({
    name: WIKI_COMMAND_NAME,
    summary: '将一份资料或想法记录进知识库',
    argHint: '<资料或想法>',
    action: Object.freeze({ kind: 'send', template: RECORD_TEMPLATE } as const),
  }),
]);

/**
 * 交给组合根的那一份来源。**与三方插件那份同一个形状**，因此两边并排进
 * `resolvePluginCommands` 的 `sources`，撞名裁决一视同仁。
 *
 * 写成函数而不是导出常量：两个组合根拿到的是同一个冻结对象没有坏处，但函数这一层
 * 让"这是一次贡献"在装配点上有个动作，与 `wikiToolExtension()` / `wikiPromptDir()`
 * 同形态——本包对外的四件事因此长得一样，漏接哪一件在装配点上都看得出来。
 */
export function wikiCommandSource(): PluginCommandSource {
  return Object.freeze({ pluginId: WIKI_PLUGIN_ID, commands: WIKI_COMMANDS });
}
