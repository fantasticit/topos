/**
 * 插件贡献的斜杠命令：**声明校验、`{args}` 展开、重名裁决**。
 *
 * 这里守的是 `topos-plugin-open-surface/design.md §3` 的三条：内置不可被覆盖、
 * 两个插件撞名两个都不装、与保留名撞名命令不装。第二条的理由不是洁癖——挑一个装
 * 等于让"哪个生效"取决于目录枚举顺序，换一台机器就变，且没有任何一处报错。
 * 因此本文件有一条**换序用例**：把插件的先后调过来，结论必须一个字不差。
 *
 * 拒绝理由按 `control/rules/user-facing-copy.md` 是要念给用户听的，但**这里不断言文案**
 * （文案一改就红，且那条规则明令禁止用断言文案来守措辞）。断言的是结构：
 * 拒绝码对不对、每条被拒的命令有没有各自留下一条记录、理由里有没有把
 * "是哪个命令、是谁提供的"这两件事说出来。
 */
import { describe, expect, it } from 'vitest';

import {
  ARGS_PLACEHOLDER,
  expandCommandTemplate,
  parsePluginCommand,
  resolvePluginCommands,
  type PluginCommand,
  type PluginCommandSource,
} from '@/plugin/commands';
import { PluginError } from '@/plugin/types';

const PLUGIN = '@acme/thing';

function declaration(overrides: Record<string, unknown> = {}): unknown {
  return {
    name: 'acme_reader',
    summary: '在资料中检索',
    action: { kind: 'send', template: '检索：{args}' },
    ...overrides,
  };
}

function sourceOf(pluginId: string, ...commands: readonly unknown[]): PluginCommandSource {
  return { pluginId, commands };
}

function namesOf(commands: readonly { readonly name: string }[]): readonly string[] {
  return [...commands.map((command) => command.name)].sort();
}

describe('插件命令的声明校验', () => {
  it('合法声明原样读出，缺省的参数提示不会被补成空串', () => {
    const command: PluginCommand = parsePluginCommand(declaration(), PLUGIN);

    expect(command).toEqual({
      name: 'acme_reader',
      summary: '在资料中检索',
      action: { kind: 'send', template: '检索：{args}' },
    });
    expect('argHint' in command).toBe(false);
  });

  it.each([
    ['连字符不在字符集里', 'acme-reader'],
    ['数字开头', '2fast'],
    ['含空格', 'acme reader'],
    ['自带斜杠', '/acme_reader'],
    ['空名字', ''],
  ])('命令名不合法即拒（%s），且错误里说得出是哪个名字', (_case, name) => {
    const failure = (): PluginCommand => parsePluginCommand(declaration({ name }), PLUGIN);

    expect(failure).toThrow(PluginError);
    expect(failure).toThrow(new RegExp(name === '' ? PLUGIN : name.replace('/', '')));
  });

  it('一行说明不能为空——清单上那一行是它，空着等于这条命令没有说明', () => {
    expect(() => parsePluginCommand(declaration({ summary: '   ' }), PLUGIN)).toThrow(PluginError);
  });

  it('一行说明里不许有换行：清单一条一行，换行能让一个插件在屏幕上伪造出别的命令', () => {
    expect(() =>
      parsePluginCommand(declaration({ summary: '检索\n  /help  列出全部命令' }), PLUGIN),
    ).toThrow(PluginError);
  });

  it('动作是闭集：不认识的动作种类当场拒，且错误里列得出认识哪几种', () => {
    const failure = (): PluginCommand =>
      parsePluginCommand(declaration({ action: { kind: 'open-page', template: 'x' } }), PLUGIN);

    expect(failure).toThrow(PluginError);
    expect(failure).toThrow(/send/u);
    expect(failure).toThrow(/insert/u);
  });

  it('两种动作都收', () => {
    const inserted = parsePluginCommand(
      declaration({ action: { kind: 'insert', template: '检索：{args}' }, argHint: '[关键词]' }),
      PLUGIN,
    );

    expect(inserted.action).toEqual({ kind: 'insert', template: '检索：{args}' });
    expect(inserted.argHint).toBe('[关键词]');
  });

  it('模板缺失或为空即拒——展开之后一个字都没有的命令发不出去', () => {
    expect(() => parsePluginCommand(declaration({ action: { kind: 'send' } }), PLUGIN)).toThrow(
      PluginError,
    );
    expect(() =>
      parsePluginCommand(declaration({ action: { kind: 'send', template: '  ' } }), PLUGIN),
    ).toThrow(PluginError);
  });

  it('参数提示写了就得是非空一行', () => {
    expect(() => parsePluginCommand(declaration({ argHint: '' }), PLUGIN)).toThrow(PluginError);
    expect(() => parsePluginCommand(declaration({ argHint: '[a]\n[b]' }), PLUGIN)).toThrow(
      PluginError,
    );
  });

  it('声明根本不是对象也要拒，而不是读出一个空壳命令', () => {
    expect(() => parsePluginCommand('acme_reader', PLUGIN)).toThrow(PluginError);
    expect(() => parsePluginCommand(null, PLUGIN)).toThrow(PluginError);
  });
});

describe('{args} 展开', () => {
  it('占位符被命令后面那段文本顶掉', () => {
    expect(expandCommandTemplate(`检索：${ARGS_PLACEHOLDER}`, '拓扑斯')).toBe('检索：拓扑斯');
  });

  it('参数为空时占位符整个消失，两端不留空白', () => {
    expect(expandCommandTemplate('检索：{args}', '')).toBe('检索：');
    expect(expandCommandTemplate('{args} 请总结', '')).toBe('请总结');
  });

  it('模板整个就是占位符且没有参数时展开成空串——宿主据此判定没有可发送的内容', () => {
    expect(expandCommandTemplate('{args}', '   ')).toBe('');
  });

  it('模板里没有占位符时参数被追加，不丢弃：丢掉用户刚敲的字是最坏的处置', () => {
    expect(expandCommandTemplate('执行部署', 'staging')).toBe('执行部署 staging');
    expect(expandCommandTemplate('执行部署', '')).toBe('执行部署');
  });

  it('占位符出现多次时全部替换：只换第一处会把一个字面的 {args} 送进模型', () => {
    expect(expandCommandTemplate('把 {args} 翻译成英文，并解释 {args} 的来源', '拓扑斯')).toBe(
      '把 拓扑斯 翻译成英文，并解释 拓扑斯 的来源',
    );
  });

  it('参数里的替换语法字面量原样代入，不被当成替换指令', () => {
    expect(expandCommandTemplate('检索：{args}', "$& $' $` $1")).toBe("检索：$& $' $` $1");
  });

  it('参数里写着 {args} 也不再展开一轮——展开只发生一次', () => {
    expect(expandCommandTemplate('检索：{args}', '{args}')).toBe('检索：{args}');
  });

  it('超长参数不截断：截断会把发出去的话改成用户没说过的样子，且没有一处说得出改在哪', () => {
    const long = '拓'.repeat(100_000);

    expect(expandCommandTemplate('检索：{args}', long)).toBe(`检索：${long}`);
  });
});

describe('重名裁决', () => {
  const builtins = ['help', 'exit', 'model'];

  it('不撞名的照装，并记得住是哪个插件提供的', () => {
    const resolution = resolvePluginCommands({
      builtins,
      reservedNames: ['pdf'],
      sources: [sourceOf(PLUGIN, declaration())],
    });

    expect(resolution.rejected).toEqual([]);
    expect(resolution.commands).toEqual([
      {
        pluginId: PLUGIN,
        name: 'acme_reader',
        summary: '在资料中检索',
        action: { kind: 'send', template: '检索：{args}' },
      },
    ]);
  });

  it('内置命令不可被覆盖：撞上内置的那条不装，内置那条一个字不动', () => {
    const resolution = resolvePluginCommands({
      builtins,
      reservedNames: [],
      sources: [sourceOf(PLUGIN, declaration({ name: 'help' }), declaration())],
    });

    expect(namesOf(resolution.commands)).toEqual(['acme_reader']);
    expect(resolution.rejected).toHaveLength(1);
    expect(resolution.rejected[0]?.code).toBe('builtin-conflict');
    expect(resolution.rejected[0]?.name).toBe('help');
    expect(resolution.rejected[0]?.reason).toContain('help');
  });

  it('两个插件撞名，两个都不装，且各留一条拒绝记录', () => {
    const resolution = resolvePluginCommands({
      builtins,
      reservedNames: [],
      sources: [
        sourceOf('@acme/one', declaration({ name: 'shared' })),
        sourceOf('@acme/two', declaration({ name: 'shared' }), declaration({ name: 'only_two' })),
      ],
    });

    expect(namesOf(resolution.commands)).toEqual(['only_two']);
    expect(resolution.rejected).toHaveLength(2);
    expect(resolution.rejected.map((each) => each.code)).toEqual([
      'plugin-conflict',
      'plugin-conflict',
    ]);
    expect(resolution.rejected.map((each) => each.pluginId).sort()).toEqual([
      '@acme/one',
      '@acme/two',
    ]);
  });

  it('换个先后顺序，结论一个字不差——"哪个生效"绝不能取决于枚举顺序', () => {
    const one = sourceOf('@acme/one', declaration({ name: 'shared' }));
    const two = sourceOf('@acme/two', declaration({ name: 'shared' }), declaration());

    const forward = resolvePluginCommands({ builtins, reservedNames: [], sources: [one, two] });
    const backward = resolvePluginCommands({ builtins, reservedNames: [], sources: [two, one] });

    expect(namesOf(forward.commands)).toEqual(namesOf(backward.commands));
    expect(namesOf(forward.commands)).toEqual(['acme_reader']);
    expect(forward.rejected.map((each) => each.name).sort()).toEqual(
      backward.rejected.map((each) => each.name).sort(),
    );
    expect(backward.rejected).toHaveLength(2);
  });

  it('同一个插件重复声明同名命令，同样都不装：谁在前也说不清该执行哪一条', () => {
    const resolution = resolvePluginCommands({
      builtins,
      reservedNames: [],
      sources: [
        sourceOf(
          PLUGIN,
          declaration({ name: 'twice', action: { kind: 'send', template: '甲' } }),
          declaration({ name: 'twice', action: { kind: 'send', template: '乙' } }),
        ),
      ],
    });

    expect(resolution.commands).toEqual([]);
    expect(resolution.rejected.map((each) => each.code)).toEqual([
      'plugin-conflict',
      'plugin-conflict',
    ]);
  });

  it('与其它能力保留名撞名时，命令不装', () => {
    const resolution = resolvePluginCommands({
      builtins,
      reservedNames: ['pdf', 'acme_reader'],
      sources: [sourceOf(PLUGIN, declaration())],
    });

    expect(resolution.commands).toEqual([]);
    expect(resolution.rejected[0]?.code).toBe('reserved-conflict');
  });

  it('既撞内置又被两个插件提供时报内置：那是用户唯一救不回来的那一种', () => {
    const resolution = resolvePluginCommands({
      builtins,
      reservedNames: ['help'],
      sources: [
        sourceOf('@acme/one', declaration({ name: 'help' })),
        sourceOf('@acme/two', declaration({ name: 'help' })),
      ],
    });

    expect(resolution.commands).toEqual([]);
    expect(resolution.rejected.map((each) => each.code)).toEqual([
      'builtin-conflict',
      'builtin-conflict',
    ]);
  });

  it('一条坏声明只拖累它自己，同一个插件的其余命令照装', () => {
    const resolution = resolvePluginCommands({
      builtins,
      reservedNames: [],
      sources: [sourceOf(PLUGIN, declaration({ name: 'acme-reader' }), declaration())],
    });

    expect(namesOf(resolution.commands)).toEqual(['acme_reader']);
    expect(resolution.rejected).toHaveLength(1);
    expect(resolution.rejected[0]?.code).toBe('invalid');
    expect(resolution.rejected[0]?.pluginId).toBe(PLUGIN);
    // 名字读得出来就带上：插件页要指得出被拒的是哪一条，"第 1 条"只在名字都读不出时才够用。
    expect(resolution.rejected[0]?.name).toBe('acme-reader');
  });

  it('每条拒绝理由都说得出是谁、是哪条命令——插件页要照着它念', () => {
    const resolution = resolvePluginCommands({
      builtins,
      reservedNames: ['acme_search'],
      sources: [
        sourceOf(
          PLUGIN,
          declaration({ name: 'help' }),
          declaration({ name: 'acme_search' }),
          declaration({ name: 'acme-bad' }),
        ),
        sourceOf('@acme/two', declaration({ name: 'dup' })),
        sourceOf('@acme/three', declaration({ name: 'dup' })),
      ],
    });

    expect(resolution.commands).toEqual([]);
    expect(resolution.rejected).toHaveLength(5);
    for (const rejection of resolution.rejected) {
      expect(rejection.reason.trim()).not.toBe('');
      expect(rejection.reason).toContain(rejection.pluginId);
    }
  });

  it('什么都没贡献时返回空表，而不是抛错', () => {
    const resolution = resolvePluginCommands({ builtins, reservedNames: [], sources: [] });

    expect(resolution).toEqual({ commands: [], rejected: [] });
  });
});
