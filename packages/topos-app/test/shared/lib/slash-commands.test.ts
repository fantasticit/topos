/**
 * 插件斜杠命令在桌面端的**纯数据面**：认表、展开、撞名裁决、与历史渲染解耦。
 *
 * 行为面（真的敲进输入框、真的提交）在 `composer-slash-commands.test.tsx`，
 * 两份合起来才把「拦下命令、不发给模型」这条通道守住：这里守判定，那里守通道。
 */
import { describe, expect, it } from 'vitest';

import { expandCommandTemplate } from '@topos/core/plugin-commands';

import { slashEffectOf, slashPicks } from '@/features/skill-catalog/model/slash-picker.js';
import {
  composeSlashCommands,
  resolveSlash,
  skillCapsuleOf,
  slashSubmissionOf,
  type SlashCommand,
} from '@/shared/lib/slash.js';

const deploy: SlashCommand = {
  name: 'deploy',
  summary: '将当前分支发布到指定环境',
  argHint: '<环境>',
  action: { kind: 'send', template: '将当前分支发布到 {args} 环境' },
};

const brief: SlashCommand = {
  name: 'brief',
  summary: '起草一份简报',
  action: { kind: 'insert', template: '请基于以下要点起草简报：' },
};

/**
 * **透传型命令**：模板就是一个 `{args}`，插件想要的正是"把用户那段话原样交给我"。
 *
 * 它完全合法（`commandOf` 只校验模板非空），而**不带参数敲它就展开成空串**。
 */
const echo: SlashCommand = {
  name: 'echo',
  summary: '把这段话原样交给模型',
  action: { kind: 'send', template: '{args}' },
};

const stub: SlashCommand = {
  name: 'stub',
  summary: '填一段模板进输入框',
  action: { kind: 'insert', template: '{args}' },
};

describe('认表', () => {
  it('表里有这个名字就判成命令，并把命令本身带出来', () => {
    const input = resolveSlash('/deploy prod', [deploy]);
    expect(input).toEqual({ kind: 'command', command: deploy, args: 'prod' });
  });

  it('表里没有的斜杠输入仍判「未注册」——它要按普通输入发出去，不许被静默吞掉', () => {
    expect(resolveSlash('/deploy prod', []).kind).toBe('unregistered');
  });
});

/**
 * **展开的四条边界，钉的是桌面端与命令行共用的那一份**（`@topos/core/plugin-commands`
 * 的 `expandCommandTemplate`）。
 *
 * 这里从前调的是 `@/slash.js` 里一个逐条对齐的镜像。留着两份的后果不是"重复"这么
 * 轻——是同一条命令在桌面端展开成一种文本、在命令行展开成另一种，且两侧的用例
 * 各自全绿。现在改坏 core 那一份，本文件与 `topos-core/test/plugin/commands.test.ts`
 * **同时**红，那正是共用一份要买的东西。
 *
 * 用例留在本包而不是搬去 core：它们同时还钉着**这个入口在 webview 的解析里真的引得
 * 动**——那是这条裁决的另一半，搬走就没人守了。
 */
describe('{args} 展开', () => {
  it('占位符处代入参数', () => {
    expect(expandCommandTemplate('发布到 {args} 环境', 'prod')).toBe('发布到 prod 环境');
  });

  it('模板里没有占位符时参数追加在末尾，不丢弃', () => {
    expect(expandCommandTemplate('起草简报', '要点一')).toBe('起草简报 要点一');
  });

  it('占位符出现多次时全部替换', () => {
    expect(expandCommandTemplate('{args} 与 {args}', 'a')).toBe('a 与 a');
  });

  it('空参数不留下多余空白', () => {
    expect([
      expandCommandTemplate('发布到 {args}', ''),
      expandCommandTemplate('起草简报', '  '),
    ]).toEqual(['发布到', '起草简报']);
  });

  it('参数里的 $& 原样代入，不被当成替换语法', () => {
    expect(expandCommandTemplate('说：{args}', "$& $'")).toBe("说：$& $'");
  });
});

describe('提交路径：拦下命令', () => {
  it('send 命令被拦下，发出去的是展开后的正文而不是命令本身', () => {
    expect(slashSubmissionOf('/deploy prod', [deploy])).toEqual({
      on: 'send',
      text: '将当前分支发布到 prod 环境',
    });
  });

  it('insert 命令被拦下，且不发送——它只填进输入框', () => {
    expect(slashSubmissionOf('/brief 要点一', [brief])).toEqual({
      on: 'insert',
      text: '请基于以下要点起草简报： 要点一',
    });
  });

  it('未注册的斜杠输入照原样发出去（铁律的第二半）', () => {
    expect(slashSubmissionOf('/nothing here', [deploy])).toEqual({
      on: 'send',
      text: '/nothing here',
    });
  });

  it('普通正文一个字都不动', () => {
    expect(slashSubmissionOf('把这段翻译一下', [deploy])).toEqual({
      on: 'send',
      text: '把这段翻译一下',
    });
  });
});

/**
 * **展开成空串的那一条：不许静默。**
 *
 * 一条透传型命令（`template: '{args}'`）后面不带参数，`{args}` 代入空串、
 * `parts.join('').trim()` 就是 `''`。命令本身合法——是这一次输入让它展开成了空。
 *
 * 不拦的话两条动作各有各的坏法，且都是本仓最不许发生的那一种：
 *
 *  - `send`：`onSend` 收到 `text: ''`，输入框被清空，**一条空消息发给了模型**，
 *    用户刚敲的那句话没了，且屏幕上、日志里都没有一个字说明为什么。
 *  - `insert`：`setText('')` 让 ProseMirror 抛 `RangeError: Empty text nodes are
 *    not allowed`，tiptap 内部接住，于是**什么都没发生**——按钮变成了死钮。
 *
 * 断言落在**发出去的到底是哪一段文本**上，而不是"有没有报错"：前者对着"把空串
 * 送出去"是有区分力的，后者不是。
 */
describe('展开成空串：按未注册办，原样发出去', () => {
  it('send 命令展开成空串时发的是用户敲的那一行，不是一条空消息', () => {
    expect(slashSubmissionOf('/echo ', [echo])).toEqual({ on: 'send', text: '/echo ' });
  });

  it('insert 命令展开成空串时同样发出去，不是"什么都没发生"', () => {
    expect(slashSubmissionOf('/stub', [stub])).toEqual({ on: 'send', text: '/stub' });
  });

  /**
   * **与"这条命令根本没装"逐字同一个结局。** 断成这样而不是各写一份字面量，是因为
   * 这一档的裁决本身就是"按未注册办"——两条路哪天分了岔，这一条当场红。
   */
  it('参数只有空白也算空，且结局与未注册那一档一字不差', () => {
    expect(slashSubmissionOf('/echo    ', [echo])).toEqual(slashSubmissionOf('/echo    ', []));
  });

  /**
   * **这一条是上面三条的对照**：同一条透传命令带上参数时必须照常展开、照常拦下。
   *
   * 没有它，把整个命令通道拆掉（`slashSubmissionOf` 恒返回 `{on:'send', text}`）
   * 也能让上面三条全绿。
   */
  it('带上参数时照常拦下，发出去的是展开后的那一段', () => {
    expect(slashSubmissionOf('/echo 把这段翻译一下', [echo])).toEqual({
      on: 'send',
      text: '把这段翻译一下',
    });
  });
});

describe('撞名裁决：技能优先', () => {
  it('与已安装技能同名的命令不装', () => {
    expect(composeSlashCommands([deploy, brief], ['deploy'])).toEqual([brief]);
  });

  it('没有同名技能时原样装上', () => {
    expect(composeSlashCommands([deploy], ['research'])).toEqual([deploy]);
  });

  it('撞名之后提交路径不再拦它——那一句按普通输入发出去，技能那条路照旧', () => {
    const table = composeSlashCommands([deploy], ['deploy']);
    expect(slashSubmissionOf('/deploy prod', table)).toEqual({
      on: 'send',
      text: '/deploy prod',
    });
  });
});

describe('历史渲染与命令表无关', () => {
  /**
   * `skillCapsuleOf` **不收命令表**（签名上就没有第二个参数）。它是结构上的保证，
   * 不是约定：同一条历史消息在装 / 不装某插件时必须渲染成同一个样子。
   */
  it('装着同名命令时，历史里的 /deploy prod 仍按「未注册即技能」判', () => {
    composeSlashCommands([deploy], []);
    expect(skillCapsuleOf('/deploy prod')).toEqual({ skillId: 'deploy', rest: 'prod' });
  });
});

describe('清单里的命令一档', () => {
  it('命令排在技能之前，且带上参数提示', () => {
    const picks = slashPicks({
      skills: [{ kind: 'skill', id: 'research', workspaceId: 'w1' }],
      experts: [],
      commands: [deploy],
      needle: '',
    });
    expect(picks.map((pick) => [pick.kind, pick.id, pick.title])).toEqual([
      ['command', 'deploy', '/deploy <环境>'],
      ['skill', 'research', 'research'],
    ]);
  });

  it('打前缀同样过滤命令', () => {
    const picks = slashPicks({ skills: [], experts: [], commands: [deploy, brief], needle: 'bri' });
    expect(picks.map((pick) => pick.id)).toEqual(['brief']);
  });

  it('选中一条命令走自己那一支，不落进 mention', () => {
    expect(slashEffectOf('command')).toEqual({ on: 'command' });
  });
});
