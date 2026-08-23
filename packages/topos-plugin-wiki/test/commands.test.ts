/**
 * 知识库贡献的斜杠命令：**声明本身立不立得住**。
 *
 * 这一份只管声明那一半——名字过不过 core 的字符集、动作是不是 `send`、模板会不会
 * 把用户那段话弄丢。**"敲下去之后资料真的落进 `wiki/raw/`"不在这里断**，那是接线
 * 那一半，判据落在两个组合根自己的用例上（`@topos/cli` 的 `wiki-command.test.ts`
 * 走的是真工作区、真运行、真磁盘）。
 *
 * 校验一律走 core 的那份实现（`parsePluginCommand` / `resolvePluginCommands` /
 * `expandCommandTemplate`），**本包不许有第二份**：本轮已经因为影子实现分叉出过两次
 * 事故，而分叉的现象是同一条命令在命令行与桌面上展开成两段不同的文本、且没有任何
 * 一处会红。
 */
import {
  ARGS_PLACEHOLDER,
  expandCommandTemplate,
  parsePluginCommand,
  resolvePluginCommands,
} from '@topos/core/plugin-commands';
import { describe, expect, it } from 'vitest';

import { WIKI_COMMANDS, WIKI_COMMAND_NAME, wikiCommandSource } from '@/commands.js';
import { WIKI_PLUGIN_ID } from '@/types.js';

/** 用户敲在命令后面的那段话。带一个 `$&`：它是 `replace` 的替换语法，必须原样留着。 */
const PAYLOAD = '季度复盘：三次事故的共同根因是 $& 这种替换语法没有被转义';

const ONLY = WIKI_COMMANDS[0];

describe('知识库贡献的那一条命令，声明立得住', () => {
  it('贡献面就是组合根喂给合表函数的那种形状：一个提供方，一批声明', () => {
    const source = wikiCommandSource();

    expect(source.pluginId).toBe(WIKI_PLUGIN_ID);
    expect(source.commands).toEqual([...WIKI_COMMANDS]);
    expect(source.commands.length).toBeGreaterThan(0);
  });

  /**
   * **过 core 那道校验，而不是过一份本包自己写的正则。**
   *
   * 名字的字符集、说明与参数提示里的不可打印字符、动作闭集，判据全在
   * `parsePluginCommand` 里。它抛，就说明这条声明在真装配时也会被拒——那时候的现象
   * 是命令一条都不出现，而用户看到的只有"什么都没发生"。
   */
  it('每一条都读得出来：名字、说明、动作全过 core 的声明校验', () => {
    for (const each of WIKI_COMMANDS) {
      expect(() => parsePluginCommand(each, WIKI_PLUGIN_ID)).not.toThrow();
    }
  });

  /**
   * **动作必须是 `send`，不是 `insert`。**
   *
   * 用户敲 `/wiki 某段话` 是要把那段话**存进去**，不是要先回到输入框里编辑它。
   * 改成 `insert` 之后什么都不会报错，只是那段话停在输入框里、再也没落盘——
   * 而这正是这条命令唯一要买的东西。
   */
  it('动作是 send：展开完直接当一次普通输入发出去', () => {
    expect(ONLY?.action.kind).toBe('send');
  });

  /**
   * **模板留了参数落点。**
   *
   * 不留的话 `expandCommandTemplate` 会把参数追加在末尾（它刻意不丢弃），
   * 于是那段资料会挂在一句指令后面、没有任何分隔——落点写明白比靠兜底强。
   */
  it('模板里有参数落点', () => {
    expect(ONLY?.action.template).toContain(ARGS_PLACEHOLDER);
  });

  /**
   * **用户那段话原样带上，并且接在一句别的话上。**
   *
   * 两半都要：只断"包含"的话，一个 `template: '{args}'` 的空壳照样过——而那种模板
   * 等于这条命令什么都没做，模型收到的只是一段没头没尾的资料，它不会知道该记录它。
   */
  it('展开之后：那段话一字不差，且前面确实多了一句交代', () => {
    const expanded = expandCommandTemplate(ONLY?.action.template ?? '', PAYLOAD);

    expect(expanded).toContain(PAYLOAD);
    expect(expanded).not.toBe(PAYLOAD);
    expect(expanded.length).toBeGreaterThan(PAYLOAD.length);
  });

  it('首尾空白不产生第二种文本：`/wiki x` 与 `/wiki x ` 展开成同一段', () => {
    const template = ONLY?.action.template ?? '';

    expect(expandCommandTemplate(template, `  ${PAYLOAD}  `)).toBe(
      expandCommandTemplate(template, PAYLOAD),
    );
  });

  /**
   * **撞名裁决收得下它。**
   *
   * 空的内置与技能名单下还被拒，说明声明本身有问题（`invalid`），那时候它在两个
   * 宿主上都装不进去。这一条与上面那条 `parsePluginCommand` 不重复：那一条走的是
   * "读不出来就抛"的路，这一条走的是批量装配那条**不抛**的路，两条路各有各的判据。
   */
  it('批量装配这一路也收得下：没有任何一条被拒', () => {
    const resolution = resolvePluginCommands({
      builtins: [],
      skills: [],
      sources: [wikiCommandSource()],
    });

    expect(resolution.rejected).toEqual([]);
    expect(resolution.commands.map((one) => one.name)).toEqual([WIKI_COMMAND_NAME]);
    expect(resolution.commands[0]?.pluginId).toBe(WIKI_PLUGIN_ID);
  });
});
