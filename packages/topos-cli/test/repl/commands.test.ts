/**
 * 斜杠命令的注册表与分派（tasks 2.2 ~ 2.10）。
 *
 * 本文件盯的是**判定**：哪一行输入被当成命令、哪一行被原样发给模型、哪一条命令
 * 动了会话、哪一条只动屏幕。至于「命令确实没进模型历史」这条，判定在这里、
 * 后果在 `session.test.ts`——那边用真会话日志验，因为只有那里验得了。
 */
import { describe, expect, it } from 'vitest';

import {
  SLASH_COMMANDS,
  commandListing,
  resolveInput,
  type SlashContext,
} from '@/repl/commands.js';
import { createReplState } from '@/repl/state.js';
import type { ReplSession, TurnSpec } from '@/repl/types.js';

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
    expect(resolveInput('/help').kind).toBe('command');
    expect(resolveInput('/etc/hosts 是什么').kind).toBe('unregistered');
    expect(resolveInput('今天几号').kind).toBe('plain');
  });

  it('未注册时把名字与原文都留着：界面要说得出它被当成了什么', () => {
    const resolved = resolveInput('/nope 带点参数');

    expect(resolved).toEqual({ kind: 'unregistered', name: 'nope', text: '/nope 带点参数' });
  });

  it('命令的参数是名字之后的整段，不再切分', () => {
    expect(resolveInput('/model gpt-x --fast')).toMatchObject({
      kind: 'command',
      args: 'gpt-x --fast',
    });
  });

  it('光一个斜杠是"给我看看有什么命令"，不是一个叫空字符串的命令', () => {
    expect(resolveInput('/').kind).toBe('listing');
  });

  it('清单里七条命令一条不少，且每条都带一行说明', () => {
    const listing = commandListing().join('\n');

    for (const name of ['/help', '/new', '/clear', '/model', '/context', '/ws', '/exit']) {
      expect(listing).toContain(name);
    }
    expect(SLASH_COMMANDS.every((command) => command.summary !== '')).toBe(true);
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
    });

    await commandNamed('context').run('', {
      ...rig.context,
      settings: { scope: 'cache-excluded', window: 10_000 },
    });
    const printed = rig.out.join('\n');

    // 口径是"已扣除缓存命中"，因此合计是 100 + 900 = 1,000，占一万的 10%。
    expect(printed).toContain('1,000/10,000');
    expect(printed).toContain('10.0%');
    // 两处提示都不该再出现：它们说的是"没配"。
    expect(printed).not.toContain('未配置');
    expect(printed).not.toContain('未声明');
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

describe('`/exit`（tasks 2.8）', () => {
  it('返回的是"结束循环"，不是"处理完了"', async () => {
    const rig = harness();

    expect(await commandNamed('exit').run('', rig.context)).toBe('exit');
    expect(await commandNamed('help').run('', rig.context)).toBe('handled');
  });
});
