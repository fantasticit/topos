/**
 * 专家配置的**实例化**（tasks 1.2 / 1.3 / 1.4 / 1.5）。
 *
 * 三条不可退让的判据在这里落地：
 *  - 工具面是**白名单**：新增一个工具不会被任何专家悄悄捡到；
 *  - 只读模式解析出的是**真的策略对象**，不是"打算只读"——它要能原样进沙箱接缝；
 *  - 未知专家名给出**可选项**，那是模型拼错名字时唯一能自救的信息。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import { createSandbox, isUnrestricted } from '@/exec';
import { assertConfinedPolicy } from '@/exec/sandbox';
import {
  DEFAULT_EXPERT_MODE,
  DEFAULT_EXPERT_TIER,
  instantiateExpertTools,
  resolveExpert,
  resolveExpertSandboxPolicy,
} from '@/expert/resolve';
import { ExpertError, type ExpertSource, type ResolvedExpert } from '@/expert/types';
import { createNodePathResolver } from '@/node/path-resolver';
import { createDefaultTools } from '@/tools/registry';
import type { Tool } from '@/tools/types';

import { stubBackend } from '../exec/support';
import { recordingSandbox, scriptedRunner } from '../tools/support';

/** 内存来源：本层只认「按名取一段文本」，读盘是 `src/node/` 的事。 */
function memorySource(files: Readonly<Record<string, string>>): ExpertSource {
  return {
    load: (name: string) => Promise.resolve(files[name] ?? null),
    list: () => Promise.resolve(Object.keys(files).sort()),
  };
}

/** 真的默认工具表：断言"一个写入工具都没有"必须对着真表，对着自己造的名字不算数。 */
function defaultTools(): readonly Tool[] {
  return createDefaultTools({
    requiredEnforcement: 'full',
    runner: scriptedRunner().runner,
    sandbox: recordingSandbox(),
    searchRunner: scriptedRunner().runner,
  });
}

const ALL_TOOL_NAMES = defaultTools().map((tool) => tool.name);

/** 会产生文件效果或执行任意命令的工具。**逐个名字**列出来，不靠"数个数"。 */
const WRITING_TOOL_NAMES = ['Write', 'Edit', 'Bash'];

function expert(overrides: Readonly<Record<string, unknown>> = {}): string {
  return JSON.stringify({
    name: 'researcher',
    description: '只查不改的调研专家',
    tools: ['Read', 'Glob', 'Grep'],
    ...overrides,
  });
}

async function resolveResearcher(
  overrides: Readonly<Record<string, unknown>> = {},
): Promise<ResolvedExpert> {
  return resolveExpert({
    knownToolNames: ALL_TOOL_NAMES,
    name: 'researcher',
    source: memorySource({ researcher: expert(overrides) }),
  });
}

/** 取回被拒的 `ExpertError`：只断言"拒了"会漏掉 code 与 available 两处契约。 */
async function rejected(run: Promise<unknown>): Promise<ExpertError> {
  try {
    await run;
  } catch (error) {
    if (error instanceof ExpertError) {
      return error;
    }
    throw error;
  }
  throw new Error('期望以 ExpertError 拒绝，但调用正常返回了——静默退化正是本文件要防的事');
}

describe('专家决定工具面', () => {
  it('尾部星号按前缀稳定展开，并在声明位置去重', async () => {
    const resolved = await resolveExpert({
      knownToolNames: [
        'Read',
        'remote__github__zebra',
        'remote__github__alpha',
        'remote__calendar__list',
      ],
      name: 'researcher',
      source: memorySource({
        researcher: expert({
          tools: ['Read', 'remote__github__*', 'remote__github__alpha'],
        }),
      }),
    });

    expect(resolved.toolNames).toEqual(['Read', 'remote__github__alpha', 'remote__github__zebra']);
  });

  it('裸星号不是前缀模式，不能绕过专家工具白名单', async () => {
    const error = await rejected(
      resolveExpert({
        knownToolNames: ['Read', 'Write', 'remote__github__list'],
        name: 'researcher',
        source: memorySource({ researcher: expert({ tools: ['*'] }) }),
      }),
    );

    expect(error.code).toBe('expert-unknown-capability');
    expect(error.message).toContain('*');
  });

  it('不含写入类工具的专家，实例化出的工具表里一个写入工具都没有', async () => {
    const resolved = await resolveResearcher();

    const instantiated = instantiateExpertTools(resolved, defaultTools());
    const names = instantiated.map((tool) => tool.name);

    // 逐个名字断言：数个数在"少给一个、多给一个"同时发生时会一起放行。
    expect(names).toEqual(['Read', 'Glob', 'Grep']);
    for (const writing of WRITING_TOOL_NAMES) {
      expect(names).not.toContain(writing);
      expect(ALL_TOOL_NAMES).toContain(writing); // 这些工具确实在可选池里，不是"本来就没有"
    }
    expect(names).not.toContain('OptionalAddon');
  });

  it('**白名单而不是黑名单**：新增一个工具不会被已有专家悄悄捡到', async () => {
    const resolved = await resolveResearcher();
    const newcomer: Tool = {
      name: 'Deploy',
      description: '将来某次装配新增的工具',
      inputSchema: { type: 'object', properties: {} },
      execute: () => Promise.resolve({ ok: true, output: '' }),
    };

    const names = instantiateExpertTools(resolved, [...defaultTools(), newcomer]).map(
      (tool) => tool.name,
    );

    expect(names).not.toContain('Deploy');
    expect(names).toEqual(['Read', 'Glob', 'Grep']);
  });

  it('工具池里缺了专家要的工具时，实例化只给真拿得到的那些', async () => {
    const resolved = await resolveResearcher();

    const names = instantiateExpertTools(
      resolved,
      defaultTools().filter((tool) => tool.name !== 'Grep'),
    ).map((tool) => tool.name);

    expect(names).toEqual(['Read', 'Glob']);
  });

  it('声明了未注册的工具名 → 报错并列出有哪些工具可选', async () => {
    const error = await rejected(
      resolveExpert({
        knownToolNames: ALL_TOOL_NAMES,
        name: 'researcher',
        source: memorySource({ researcher: expert({ tools: ['Read', 'Nuke'] }) }),
      }),
    );

    expect(error.code).toBe('expert-unknown-capability');
    expect(error.message).toContain('Nuke');
    expect(error.message).toContain('Read');
  });

  it('工具池为空时，任何工具声明都是错的——不静默变成"没有工具"', async () => {
    const error = await rejected(
      resolveExpert({
        knownToolNames: [],
        name: 'researcher',
        source: memorySource({ researcher: expert() }),
      }),
    );

    expect(error.code).toBe('expert-unknown-capability');
  });
});

/**
 * **「这次装配没装那个插件」与「工具名写错了」是两件事，处置也不一样。**
 *
 * 能力块外置之后，一个工具名不在 `knownToolNames` 里有两种完全不同的原因：
 * 这台部署没装贡献它的那个插件，或者配置里那一行是个错字。core 分不出来——
 * 它认识的工具名就是本次装配注册的那一批，插件的名字它一个都不认识，
 * 而让它认识就等于把刚搬出去的东西搬回来。
 *
 * 知道答案的是**写这份专家配置的人**：他清楚 `OptionalAddon` 是"有就用、没有也能干活"，
 * 而 `Read` 是"没有就别起我"。于是判据落在声明上——`tools` 是硬要求（不认识即抛，
 * 一个字没松），`optionalTools` 是"装了就给"。
 *
 * 这不是新发明的宽容：`registeredNameOf` 对命令工具早就有同一形状的静默丢弃
 * （"这台机器整体没有的能力"），本节只是把那条从一张写死的词汇表变成可声明的。
 */
describe('专家的可选工具', () => {
  it('本次装配注册了它 → 照常拿得到，与写在硬要求里没有区别', async () => {
    const resolved = await resolveResearcher({ tools: ['Read'], optionalTools: ['Grep'] });

    expect(resolved.toolNames).toEqual(['Read', 'Grep']);
    expect(instantiateExpertTools(resolved, defaultTools()).map((tool) => tool.name)).toEqual([
      'Read',
      'Grep',
    ]);
  });

  it('本次装配没注册它 → 专家照常起得来，只是少这一样', async () => {
    const resolved = await resolveExpert({
      knownToolNames: ALL_TOOL_NAMES,
      name: 'researcher',
      source: memorySource({
        researcher: expert({ tools: ['Read'], optionalTools: ['OptionalAddon'] }),
      }),
    });

    expect(ALL_TOOL_NAMES).not.toContain('OptionalAddon');
    expect(resolved.toolNames).toEqual(['Read']);
  });

  it('可选那一栏放宽的只是它自己：硬要求里的错字照样抛', async () => {
    const error = await rejected(
      resolveExpert({
        knownToolNames: ALL_TOOL_NAMES,
        name: 'researcher',
        source: memorySource({
          researcher: expert({ tools: ['Read', 'Nuke'], optionalTools: ['OptionalAddon'] }),
        }),
      }),
    );

    expect(error.code).toBe('expert-unknown-capability');
    expect(error.message).toContain('Nuke');
  });

  it('同一个名字既硬要求又可选 → 当场拒绝，不许有一半的要求', async () => {
    const error = await rejected(
      resolveExpert({
        knownToolNames: ALL_TOOL_NAMES,
        name: 'researcher',
        source: memorySource({
          researcher: expert({ tools: ['Read', 'Grep'], optionalTools: ['Grep'] }),
        }),
      }),
    );

    expect(error.code).toBe('expert-invalid');
    expect(error.message).toContain('Grep');
  });

  it('可选的命令工具跟着方言换名字，与硬要求那一栏同一条规矩', async () => {
    const resolved = await resolveExpert({
      knownToolNames: ['Read', 'PowerShell'],
      name: 'researcher',
      source: memorySource({
        researcher: expert({ tools: ['Read'], optionalTools: ['Bash'] }),
      }),
    });

    expect(resolved.toolNames).toEqual(['Read', 'PowerShell']);
  });
});

describe('专家决定文件效果模式', () => {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'topos-expert-')));
  const root = path.join(base, 'ws');
  fs.mkdirSync(root, { recursive: true });
  const resolver = createNodePathResolver();

  afterAll(() => {
    fs.rmSync(base, { recursive: true, force: true });
  });

  it('声明只读模式 → 解析出的是真的只读策略对象，能原样进沙箱接缝', async () => {
    const resolved = await resolveResearcher({ mode: 'read-only' });

    const { policy, modeSource } = resolveExpertSandboxPolicy(resolved, {
      resolver,
      workspaceRoot: path.join(root, '.', 'sub', '..'),
    });

    expect(policy.mode).toBe('read-only');
    expect(modeSource).toBe('deployment');
    expect(policy.workspaceRoot).toBe(root); // 已 realpath + 词法规范化，不是原样回传
    expect(isUnrestricted(policy)).toBe(false);
    // "真的策略对象"的判据：受限策略的守卫放行，且沙箱后端拿到的模式就是 read-only。
    const confined = assertConfinedPolicy(policy);
    const wrapped = createSandbox({ backends: [stubBackend({ id: 'probe' })] }).confine(
      ['/bin/ls'],
      confined,
    );
    expect(wrapped.argv).toContain('read-only');
  });

  it('专家声明的模式压过部署缺省——只读专家不会继承外面更宽的模式', async () => {
    const resolved = await resolveResearcher({ mode: 'read-only' });

    const { policy } = resolveExpertSandboxPolicy(resolved, { resolver, workspaceRoot: root });

    expect(policy.mode).not.toBe('workspace-write');
    expect(policy.mode).toBe('read-only');
  });

  it('显式批准是**唯一**能覆盖专家模式的通道（提权须经审批）', async () => {
    const resolved = await resolveResearcher({ mode: 'read-only' });

    const { policy, modeSource } = resolveExpertSandboxPolicy(resolved, {
      approvedMode: 'workspace-write',
      resolver,
      workspaceRoot: root,
    });

    expect(policy.mode).toBe('workspace-write');
    expect(modeSource).toBe('approval');
  });

  it('声明可写模式的专家解析出的就是可写策略——模式不是装饰', async () => {
    const resolved = await resolveResearcher({ mode: 'workspace-write' });

    const { policy } = resolveExpertSandboxPolicy(resolved, { resolver, workspaceRoot: root });

    expect(policy.mode).toBe('workspace-write');
  });

  it('专家配置里**声明不出** danger-full-access——不受限执行不是数据能表达的东西', async () => {
    // 曾经的契约缺口：`mode` 的类型是三档的 `SandboxMode`，于是一份**来自插件**的
    // 专家配置能声明完全不受限，而 `types.ts` 又说「这条界线让专家可以来自插件而
    // 不必信任它」。两句话对不上，已收成 `ConfinedSandboxMode`：能往
    // `<ws>/experts/` 放一个 json 的人，不该顺带拿到沙箱的总开关。
    const error = await resolveResearcher({ mode: 'danger-full-access' }).then(
      () => undefined,
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(ExpertError);
    expect((error as ExpertError).code).toBe('expert-unknown-capability');
    // 报错里要列出真正可选的两档——模型/用户据此改对，而不是猜。
    expect((error as ExpertError).message).toContain('read-only');
    expect((error as ExpertError).message).toContain('workspace-write');
  });

  it('缺省模式在**每一条路径**上都是 read-only', async () => {
    const resolved = await resolveResearcher();

    const { policy } = resolveExpertSandboxPolicy(resolved, { resolver, workspaceRoot: root });

    // 先断行为再断常量：常量若被改坏，红的必须是"实例与策略变宽了"这件事本身。
    expect(resolved.mode).toBe('read-only');
    expect(policy.mode).toBe('read-only');
    expect(isUnrestricted(policy)).toBe(false);
    expect(DEFAULT_EXPERT_MODE).toBe('read-only');
  });
});

describe('实例化的缺省', () => {
  it('未声明档位时给出确定的缺省', async () => {
    const resolved = await resolveResearcher();

    expect(resolved.tier).toBe(DEFAULT_EXPERT_TIER);
    expect(DEFAULT_EXPERT_TIER).toBe('balanced');
  });

  it('声明了的档位原样保留', async () => {
    const resolved = await resolveResearcher({ tier: 'deep' });

    expect(resolved.tier).toBe('deep');
  });
});

describe('未知专家名', () => {
  it('给出可读原因并列出有哪些可选', async () => {
    const source = memorySource({
      researcher: expert(),
      writer: expert({ name: 'writer' }),
    });

    const error = await rejected(
      resolveExpert({ knownToolNames: ALL_TOOL_NAMES, name: 'reseacher', source }),
    );

    expect(error.code).toBe('expert-not-found');
    expect(error.available).toEqual(['researcher', 'writer']);
    expect(error.message).toContain('reseacher');
    expect(error.message).toContain('researcher');
  });

  it('一个专家都没有登记时，可选项是空表而不是缺席', async () => {
    const error = await rejected(
      resolveExpert({
        knownToolNames: ALL_TOOL_NAMES,
        name: 'researcher',
        source: memorySource({}),
      }),
    );

    expect(error.code).toBe('expert-not-found');
    expect(error.available).toEqual([]);
  });
});

describe('配置损坏不得退化成"什么都能干"的默认专家', () => {
  const broken = [
    { why: '非法 JSON', text: '{oops', code: 'expert-invalid' },
    {
      why: '缺 tools',
      text: JSON.stringify({ name: 'researcher', description: 'd' }),
      code: 'expert-invalid',
    },
    {
      why: '未知模式',
      text: expert({ mode: 'full-access-please' }),
      code: 'expert-unknown-capability',
    },
    { why: '未知档位', text: expert({ tier: 'genius' }), code: 'expert-unknown-capability' },
    { why: '未知工具', text: expert({ tools: ['Nuke'] }), code: 'expert-unknown-capability' },
  ] as const;

  for (const { why, text, code } of broken) {
    it(`${why} → 以 ${code} 拒绝，没有任何工具面被实例化出来`, async () => {
      const run = resolveExpert({
        knownToolNames: ALL_TOOL_NAMES,
        name: 'researcher',
        source: memorySource({ researcher: text }),
      });

      const error = await rejected(run);

      expect(error.code).toBe(code);
    });
  }

  it('一次遍历：每一种损坏都没有产出实例，更没有产出一个可写的实例', async () => {
    const produced: unknown[] = [];
    for (const { text } of broken) {
      try {
        produced.push(
          await resolveExpert({
            knownToolNames: ALL_TOOL_NAMES,
            name: 'researcher',
            source: memorySource({ researcher: text }),
          }),
        );
      } catch (error) {
        expect(error).toBeInstanceOf(ExpertError);
      }
    }

    expect(produced).toEqual([]);
  });
});
