/**
 * 斜杠命令的注册表与分派（tasks 2.2 ~ 2.10）。
 *
 * 本文件盯的是**判定**：哪一行输入被当成命令、哪一行被原样发给模型、哪一条命令
 * 动了会话、哪一条只动屏幕。至于「命令确实没进模型历史」这条，判定在这里、
 * 后果在 `session.test.ts`——那边用真会话日志验，因为只有那里验得了。
 */
import type { PluginCommandSource } from '@topos/core/plugin-commands';
import { describe, expect, it } from 'vitest';

import {
  SLASH_COMMANDS,
  commandListing,
  composeSlashCommands,
  resolveInput,
  type SlashContext,
  type SlashEntry,
} from '@/repl/commands.js';
import { createReplState } from '@/repl/state.js';
import type { ReplSession, TurnSpec } from '@/repl/types.js';

/** 只有内置那几条的表。**没有任何一处再从缺省参数里变出它来**，因此这里显式造。 */
const BUILTIN_TABLE = composeSlashCommands({ sources: [], reservedNames: [] }).entries;

function sourceOf(pluginId: string, ...commands: readonly unknown[]): PluginCommandSource {
  return { pluginId, commands };
}

/** 一条合法的插件命令声明；`overrides` 用来造各种撞名与另一种动作。 */
function declaration(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    name: 'acme_reader',
    summary: '在资料中检索',
    action: { kind: 'send', template: '检索：{args}' },
    ...overrides,
  };
}

function namesOf(entries: readonly SlashEntry[]): readonly string[] {
  return entries.map((entry) => entry.command.name);
}

interface Harness {
  readonly context: SlashContext;
  readonly out: string[];
  readonly cleared: () => number;
  readonly session: ReplSession;
}

function harness(workspaces: readonly string[] = ['ws-a', 'ws-b']): Harness {
  const out: string[] = [];
  let cleared = 0;
  let sessionId = 'sess-1';
  let workspaceId = 'ws-a';
  let modelName = 'model-a';
  const session: ReplSession = {
    get sessionId(): string {
      return sessionId;
    },
    get workspaceId(): string {
      return workspaceId;
    },
    get modelName(): string {
      return modelName;
    },
    ledger: { runsOpened: 0, runsReleased: 0, sessionsOpened: 1, workspacesOpened: 1 },
    beginTurn: (_spec: TurnSpec) => Promise.reject(new Error('本文件不起运行')),
    renew: (): string => {
      sessionId = 'sess-2';
      return sessionId;
    },
    useModel: (next: string): void => {
      modelName = next;
    },
    listWorkspaces: () => Promise.resolve(workspaces),
    useWorkspace: async (next: string): Promise<void> => {
      if (!workspaces.includes(next)) {
        throw new Error(`工作区 ${next} 不存在`);
      }
      workspaceId = next;
      sessionId = 'sess-ws';
    },
    dispose: () => undefined,
  };
  return {
    out,
    cleared: () => cleared,
    session,
    context: {
      out: (text) => out.push(text),
      session,
      state: createReplState(),
      commands: BUILTIN_TABLE,
      clearScreen: () => {
        cleared += 1;
      },
    },
  };
}

function commandNamed(name: string) {
  const found = SLASH_COMMANDS.find((each) => each.name === name);
  if (found === undefined) {
    throw new Error(`没有注册命令 ${name}`);
  }
  return found;
}

describe('哪一行是命令（tasks 2.2 / 2.9 / 2.10）', () => {
  it('注册过的名字才被拦下，其余以斜杠开头的输入是普通输入', () => {
    expect(resolveInput('/help', BUILTIN_TABLE).kind).toBe('command');
    expect(resolveInput('/etc/hosts 是什么', BUILTIN_TABLE).kind).toBe('unregistered');
    expect(resolveInput('今天几号', BUILTIN_TABLE).kind).toBe('plain');
  });

  it('未注册时把名字与原文都留着：界面要说得出它被当成了什么', () => {
    const resolved = resolveInput('/nope 带点参数', BUILTIN_TABLE);

    expect(resolved).toEqual({ kind: 'unregistered', name: 'nope', text: '/nope 带点参数' });
  });

  it('命令的参数是名字之后的整段，不再切分', () => {
    expect(resolveInput('/model gpt-x --fast', BUILTIN_TABLE)).toMatchObject({
      kind: 'command',
      args: 'gpt-x --fast',
    });
  });

  it('光一个斜杠是"给我看看有什么命令"，不是一个叫空字符串的命令', () => {
    expect(resolveInput('/', BUILTIN_TABLE).kind).toBe('listing');
  });

  it('清单里七条命令一条不少，且每条都带一行说明', () => {
    const listing = commandListing(BUILTIN_TABLE).join('\n');

    for (const name of ['/help', '/new', '/clear', '/model', '/context', '/ws', '/exit']) {
      expect(listing).toContain(name);
    }
    expect(SLASH_COMMANDS.every((command) => command.summary !== '')).toBe(true);
  });
});

/**
 * 合成表（`topos-plugin-open-surface` design §3）。
 *
 * 这一节验的是**命令行真的走了 core 那三条重名裁决**，而不是在这一头另拼一套：
 * 拼两套的后果是同一个插件在命令行与桌面上生效与否不一样，且两边都不报错。
 */
describe('合成表：内置七条 + 插件贡献', () => {
  it('插件贡献的命令进了表，且带着提供方——清单要说得出是谁给的', () => {
    const composed = composeSlashCommands({
      sources: [sourceOf('acme-reader', declaration())],
      reservedNames: [],
    });

    expect(namesOf(composed.entries)).toEqual([
      ...SLASH_COMMANDS.map((c) => c.name),
      'acme_reader',
    ]);
    expect(composed.rejected).toEqual([]);
    const added = composed.entries.at(-1);
    expect(added?.kind).toBe('plugin');
    expect(added?.kind === 'plugin' ? added.command.pluginId : undefined).toBe('acme-reader');
  });

  it('顶不掉内置命令：被拒的那条留下了理由，而内置那条照样分派得动', () => {
    const composed = composeSlashCommands({
      sources: [sourceOf('acme-reader', declaration({ name: 'help' }))],
      reservedNames: [],
    });

    expect(namesOf(composed.entries)).toEqual(SLASH_COMMANDS.map((c) => c.name));
    expect(composed.rejected.map((each) => each.code)).toEqual(['builtin-conflict']);
    // 理由要能直接念给用户：空串等于什么都没说。
    expect(composed.rejected.every((each) => each.reason.trim() !== '')).toBe(true);
    expect(resolveInput('/help', composed.entries).kind).toBe('command');
  });

  it('两个插件撞名两个都不装，与扩展能力撞名则命令不装——每一条都拿得到理由', () => {
    const clash = composeSlashCommands({
      sources: [sourceOf('acme-reader', declaration()), sourceOf('other-reader', declaration())],
      reservedNames: [],
    });
    const skilled = composeSlashCommands({
      sources: [sourceOf('acme-reader', declaration())],
      reservedNames: ['acme_reader'],
    });

    expect(namesOf(clash.entries)).not.toContain('acme_reader');
    expect(clash.rejected.map((each) => each.pluginId)).toEqual(['acme-reader', 'other-reader']);
    expect(namesOf(skilled.entries)).not.toContain('acme_reader');
    expect(skilled.rejected.map((each) => each.code)).toEqual(['reserved-conflict']);
  });

  it('声明本身读不出来时只拖累它自己，同一个插件的另一条照样装得上', () => {
    const composed = composeSlashCommands({
      sources: [sourceOf('acme-reader', declaration({ name: '不是合法名字' }), declaration())],
      reservedNames: [],
    });

    expect(namesOf(composed.entries)).toContain('acme_reader');
    expect(composed.rejected.map((each) => each.code)).toEqual(['invalid']);
  });
});

/**
 * 两种动作各自落在哪儿（design §3「`send` 今天无处落地」那一段）。
 *
 * `send` **直接展开成 `plain`**：它因此天然走完既有的发送路径，而铁律的两个"不"
 * 一个字都没松——被拦下的是命令本身，发出去的是它展开的文本，那本来就该进历史。
 */
describe('插件命令的两种动作', () => {
  const table = composeSlashCommands({
    sources: [
      sourceOf(
        'acme-reader',
        declaration(),
        declaration({ name: 'acme_draft', action: { kind: 'insert', template: '请起草：{args}' } }),
      ),
    ],
    reservedNames: [],
  }).entries;

  it('`send` 展开成普通输入，命令与斜杠一个字都不留在里面', () => {
    expect(resolveInput('/acme_reader 拓扑斯', table)).toEqual({
      kind: 'plain',
      text: '检索：拓扑斯',
    });
  });

  it('展开的规矩仍由 core 说了算：没有占位符时参数追加在末尾，不丢字', () => {
    const appended = composeSlashCommands({
      sources: [
        sourceOf(
          'acme-ops',
          declaration({ name: 'deploy', action: { kind: 'send', template: '执行部署' } }),
        ),
      ],
      reservedNames: [],
    }).entries;

    expect(resolveInput('/deploy staging', appended)).toEqual({
      kind: 'plain',
      text: '执行部署 staging',
    });
  });

  it('`insert` 是另一支：它不是普通输入，得由界面层落地', () => {
    expect(resolveInput('/acme_draft 年度总结', table)).toEqual({
      kind: 'insert',
      text: '请起草：年度总结',
    });
  });

  it('插件命令同样逐字匹配：名字对不上仍是"未注册"，不许被吞掉', () => {
    expect(resolveInput('/acme_READER 拓扑斯', table)).toMatchObject({ kind: 'unregistered' });
  });
});

describe('`/new` 与 `/clear` 是两件事（tasks 2.4）', () => {
  it('`/new` 换会话并清空累计用量', async () => {
    const rig = harness();
    rig.context.state.record({
      inputTokens: 5,
      outputTokens: 6,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      turns: 1,
      wallMs: 1,
    });

    await commandNamed('new').run('', rig.context);

    expect(rig.session.sessionId).toBe('sess-2');
    expect(rig.context.state.facts).toEqual({
      rounds: 0,
      usage: {
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        turns: 0,
        wallMs: 0,
      },
    });
  });

  it('`/clear` 只动屏幕：会话没换，累计用量也没清', async () => {
    const rig = harness();
    const usage = {
      inputTokens: 5,
      outputTokens: 6,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      turns: 1,
      wallMs: 1,
    };
    rig.context.state.record(usage);

    await commandNamed('clear').run('', rig.context);

    expect(rig.cleared()).toBe(1);
    expect(rig.session.sessionId).toBe('sess-1');
    expect(rig.context.state.facts).toEqual({ rounds: 1, usage });
  });

  it('两条命令的说明里各自点明了后果，不能读成同一件事', async () => {
    const rig = harness();

    await commandNamed('new').run('', rig.context);
    const afterNew = rig.out.join('\n');
    rig.out.length = 0;
    await commandNamed('clear').run('', rig.context);
    const afterClear = rig.out.join('\n');

    // 不对称的那一侧要说得更重：以为清了屏其实清了历史，会把做到一半的工作抹掉。
    expect(afterNew).toContain('历史已清空');
    expect(afterClear).toContain('保持不变');
    expect(afterClear).not.toContain('历史已清空');
  });
});

describe('`/model`（tasks 2.5）', () => {
  it('不带参数只报当前模型，不改任何东西', async () => {
    const rig = harness();

    await commandNamed('model').run('', rig.context);

    expect(rig.session.modelName).toBe('model-a');
    expect(rig.out.join('')).toContain('model-a');
  });

  it('带参数就切换，且说清下一轮才生效', async () => {
    const rig = harness();

    await commandNamed('model').run('model-b', rig.context);

    expect(rig.session.modelName).toBe('model-b');
    expect(rig.out.join('')).toContain('下一轮');
  });
});

describe('`/context`（tasks 2.6）', () => {
  it('报的是绝对数值，**一个百分比都不出现**——猜一个窗口去算比例比不算更糟', async () => {
    const rig = harness();
    rig.context.state.record({
      inputTokens: 120,
      outputTokens: 34,
      cacheReadTokens: 7,
      cacheWriteTokens: 8,
      turns: 2,
      wallMs: 5,
    });

    await commandNamed('context').run('', rig.context);
    const printed = rig.out.join('\n');

    expect(printed).toContain('120');
    expect(printed).toContain('34');
    expect(printed).not.toContain('%');
  });

  it('配了窗口与口径之后才给比例，且与状态栏用的是同一个算法', async () => {
    const rig = harness();
    rig.context.state.record({
      inputTokens: 100,
      outputTokens: 10,
      cacheReadTokens: 900,
      cacheWriteTokens: 0,
      turns: 1,
      wallMs: 5,
      peakInputTokens: 1_000,
    });

    await commandNamed('context').run('', {
      ...rig.context,
      settings: { scope: 'cache-excluded', window: 10_000 },
    });
    const printed = rig.out.join('\n');

    // 只跑了一步，单次请求就是 100 + 900 = 1,000，占一万的 10%。
    expect(printed).toContain('1,000/10,000');
    expect(printed).toContain('10.0%');
    // 两处提示都不该再出现：它们说的是"没配"。
    expect(printed).not.toContain('未配置');
    expect(printed).not.toContain('未声明');
  });

  /** 累计量逐轮相加，单次请求的量取最近一轮——它说的是"现在装了多少"。 */
  it('跨轮次：累计照加，比例只看最近一轮的单次请求', async () => {
    const rig = harness();
    const run = { outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0, turns: 5, wallMs: 5 };
    rig.context.state.record({ ...run, inputTokens: 30_000, peakInputTokens: 8_000 });
    rig.context.state.record({ ...run, inputTokens: 50_000, peakInputTokens: 4_000 });

    await commandNamed('context').run('', {
      ...rig.context,
      settings: { scope: 'cache-excluded', window: 10_000 },
    });
    const printed = rig.out.join('\n');

    expect(printed).toContain('4,000/10,000');
    expect(printed).toContain('40.0%');
    expect(printed).toContain('累计 80,000');
  });

  it('只配了窗口没声明口径时仍然不给比例——分子都算不出来', async () => {
    const rig = harness();
    rig.context.state.record({
      inputTokens: 100,
      outputTokens: 10,
      cacheReadTokens: 900,
      cacheWriteTokens: 0,
      turns: 1,
      wallMs: 5,
    });

    await commandNamed('context').run('', {
      ...rig.context,
      settings: { scope: undefined, window: 10_000 },
    });
    const printed = rig.out.join('\n');

    expect(printed).not.toContain('%');
    // 而且要说清楚缺的是什么，以及去哪儿配。
    expect(printed).toContain('TOPOS_MODEL_USAGE_SCOPE');
  });

  it('两者都没配时，两条提示各说各的缺口', async () => {
    const rig = harness();

    await commandNamed('context').run('', rig.context);
    const printed = rig.out.join('\n');

    expect(printed).toContain('TOPOS_MODEL_CONTEXT_WINDOW');
    expect(printed).toContain('TOPOS_MODEL_USAGE_SCOPE');
  });
});

describe('`/ws`（tasks 2.7）', () => {
  it('不带参数列出全部工作区，并标出当前这个', async () => {
    const rig = harness();

    await commandNamed('ws').run('', rig.context);

    expect(rig.out).toEqual(['* ws-a', '  ws-b']);
  });

  it('一个工作区都没有时如实说，而不是打一张空表', async () => {
    const rig = harness([]);

    await commandNamed('ws').run('', rig.context);

    expect(rig.out.join('')).toContain('还没有');
  });

  it('带参数切换：工作区换了，会话随之新开', async () => {
    const rig = harness();

    await commandNamed('ws').run('ws-b', rig.context);

    expect(rig.session.workspaceId).toBe('ws-b');
    expect(rig.session.sessionId).toBe('sess-ws');
  });

  it('切到一个不存在的工作区时报失败，且当前工作区一动不动', async () => {
    const rig = harness();

    await commandNamed('ws').run('ws-nope', rig.context);

    expect(rig.session.workspaceId).toBe('ws-a');
    expect(rig.out.join('')).toContain('切换失败');
  });
});

describe('`/help` 念的是上下文里那张表', () => {
  it('插件命令列得出来——`/help` 若只认内置那七条，这里不会有任何一处报错', async () => {
    const rig = harness();
    const composed = composeSlashCommands({
      sources: [sourceOf('acme-reader', declaration())],
      reservedNames: [],
    });

    await commandNamed('help').run('', { ...rig.context, commands: composed.entries });

    expect(rig.out.join('\n')).toContain('/acme_reader');
  });
});

describe('`/exit`（tasks 2.8）', () => {
  it('返回的是"结束循环"，不是"处理完了"', async () => {
    const rig = harness();

    expect(await commandNamed('exit').run('', rig.context)).toBe('exit');
    expect(await commandNamed('help').run('', rig.context)).toBe('handled');
  });
});
