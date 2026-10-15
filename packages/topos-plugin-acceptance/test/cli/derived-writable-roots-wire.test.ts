/**
 * **派生运行（子代理 / 团队成员）的额外可写根，命令行这一侧真的接上了。**
 *
 * 这条以前是断的，断法与本仓栽过的每一次接线漏接同形——**两个方向都不响**：
 *
 *  1. `childAgentConfig` 把 `extraWritableRoots` **整个换掉、不继承父代理那一份**
 *     （那一份是为"用户直接在对话的那个 agent"开的）。命令行没把新的那份递下去，
 *     于是一个 `workspace-write` 的子代理丢掉了 `$HOME`——`npm install` 要写
 *     `~/.npm`、pip 要写 `~/.cache`，全部当场 `EPERM`。那正是
 *     `defaultWritableRootsFor` 的文件头记着的那个故障（用户原话「沙箱的机制导致
 *     正常的任务都无法执行」）。
 *  2. 一个**只读**的子代理拿不到 owner 声明的落点，手里的 owner 写入工具于是必然失败。
 *
 * 桌面宿主接了，命令行没接——而这正是 `defaultWritableRootsFor` 上那句「各写一份的
 * 下场是命令行与桌面在同一台机器上对『能写哪儿』给出不同答案」说的那种分叉。
 *
 * 断言落在**装配的产物**上（`AgentConfig.extensions` 那两格）而不是"我传了什么"：
 * 后者测的是这一行代码存在，前者测的是它到得了消费者手里。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { defaultWritableRootsFor } from '@topos/core/deploy';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';
import {
  agentExtensionContribution,
  promptContribution,
  toolExtensionContribution,
} from '@topos/plugin-node-api';
import { SUBAGENT_CONFIG_KEY } from '@topos/plugin-subagent';

import { pluginWiringOf } from '@cli/commands/runtime-plugin-wiring.js';
import { captureCliPluginGeneration } from '@cli/commands/plugin-generation.js';
import { openProcess, openWorkspace } from '@cli/commands/runtime.js';
import { workspaceCatalogPromptProjection } from '@cli/commands/runtime-scopes.js';

import { makeHome } from '@cli-test/fixtures/agent-home.js';
import type { TempHome } from '@cli-test/fixtures/agent-home.js';

const homes: TempHome[] = [];

afterEach(async () => {
  await Promise.all(homes.splice(0).map((each) => each.cleanup()));
});

const ROOTS = {
  readOnly: ['/tmp/topos-probe/out', '/tmp/topos-probe/drafts'],
  workspaceWrite: ['/tmp/topos-probe/out', '/tmp/topos-probe/drafts', '/tmp/topos-probe/home'],
} as const;

function home(extra: Readonly<Record<string, string>> = {}): {
  readonly made: TempHome;
  readonly env: Readonly<Record<string, string>>;
} {
  const made = makeHome();
  homes.push(made);
  return { made, env: made.env(extra) };
}

/** 装配一次，只关心 `extensions` 那几格。专家与工具面在这条用例里都不参与判定。 */
async function wiringOf(
  derivedWritableRoots:
    | { readonly readOnly: readonly string[]; readonly workspaceWrite: readonly string[] }
    | undefined,
  includeDelegationOwner = true,
): Promise<Readonly<Record<string, unknown>>> {
  const { made, env } = home();
  const workspace = await openWorkspace(openProcess({ home: made.home, env }), {
    userId: 'local',
    workspaceId: 'default',
    createIfMissing: true,
  });
  const pluginRun = {
    extensions: includeDelegationOwner
      ? {
          [SUBAGENT_CONFIG_KEY]: {
            ...(derivedWritableRoots === undefined
              ? {}
              : { extraWritableRootsByMode: derivedWritableRoots }),
          },
        }
      : {},
    promptVars: {},
    promptFlags: {},
    optionalExpertToolNames: [],
  };
  const generation = captureCliPluginGeneration(undefined);
  const wiring = pluginWiringOf(
    workspace,
    pluginRun,
    { modelBindingStatus: { isBound: () => false } },
    generation,
    generation.execution(),
  );
  return (wiring.extensions ?? {}) as Readonly<Record<string, unknown>>;
}

async function disabledCatalogToolExtensionCount(): Promise<number> {
  const { made, env } = home();
  const workspace = await openWorkspace(openProcess({ home: made.home, env }), {
    userId: 'local',
    workspaceId: 'default',
    createIfMissing: true,
  });
  const registry = createPluginContributionRegistry();
  registry.register(
    { id: '@fixture/disabled', version: '1.0.0', generation: 1 },
    'tool',
    'disabled_probe',
    { toolExtension: () => [] },
  );
  const generation = captureCliPluginGeneration(registry, new Set());
  const wiring = pluginWiringOf(
    workspace,
    { extensions: {}, promptVars: {}, promptFlags: {}, optionalExpertToolNames: [] },
    { modelBindingStatus: { isBound: () => false } },
    generation,
    generation.execution(),
  );
  return wiring.toolExtensions?.length ?? 0;
}

function rootsOf(block: unknown): unknown {
  return (block as { readonly extraWritableRootsByMode?: unknown } | undefined)
    ?.extraWritableRootsByMode;
}

describe('命令行把派生运行的可写根递了下去', () => {
  it('运行快照中停用的 catalog 贡献不参与物化', async () => {
    expect(await disabledCatalogToolExtensionCount()).toBe(0);
  });

  it('enabled 集合已排除的 owner 不复活工具、扩展与提示词投影面', async () => {
    const { made, env } = home();
    const registry = createPluginContributionRegistry();
    const owner = { id: '@fixture/disabled-owner', version: '1.0.0', generation: 1 };
    registry.register(
      owner,
      'tool',
      'probe',
      toolExtensionContribution(() => []),
    );
    registry.register(
      owner,
      'interceptor',
      'probe',
      agentExtensionContribution(() => ({})),
    );
    registry.register(
      owner,
      'prompt',
      'probe',
      promptContribution({ dir: '/tmp/probe-prompt', flagNames: ['probeLead', 'probeAdmin'] }),
    );
    const workspace = await openWorkspace(openProcess({ home: made.home, env }), {
      userId: 'local',
      workspaceId: 'default',
      createIfMissing: true,
      pluginContributions: registry,
    });
    const lateOwner = { id: '@fixture/late-disabled', version: '1.0.0', generation: 1 };
    registry.register(
      lateOwner,
      'prompt',
      'late',
      promptContribution({ dir: '/tmp/late-prompt', flagNames: ['probeLead'] }),
    );
    const disabledGeneration = captureCliPluginGeneration(registry, new Set());

    const wiring = pluginWiringOf(
      workspace,
      { extensions: {}, promptVars: {}, promptFlags: {}, optionalExpertToolNames: [] },
      { modelBindingStatus: { isBound: () => false } },
      disabledGeneration,
      disabledGeneration.execution(),
      workspaceCatalogPromptProjection(workspace),
    );

    expect(wiring.toolExtensions).toHaveLength(0);
    expect(wiring.agentExtensions).toEqual([]);
    expect(wiring.promptContext?.flags).toMatchObject({ probeLead: false, probeAdmin: false });

    const takeover = captureCliPluginGeneration(registry, new Set([lateOwner.id]));
    expect(() =>
      pluginWiringOf(
        workspace,
        { extensions: {}, promptVars: {}, promptFlags: {}, optionalExpertToolNames: [] },
        { modelBindingStatus: { isBound: () => false } },
        takeover,
        takeover.execution(),
        workspaceCatalogPromptProjection(workspace),
      ),
    ).toThrow(expect.objectContaining({ code: 'PLUGIN_PROMPT_FLAG_OWNER_CONFLICT' }));
  });

  it('子代理那一格拿到了这次算好的可写根——不给它，子代理连 npm install 都跑不了', async () => {
    const extensions = await wiringOf(ROOTS);

    expect(rootsOf(extensions[SUBAGENT_CONFIG_KEY])).toEqual(ROOTS);
  });

  /**
   * **不给就是 `undefined`，不是空表。** `resolveSandboxPolicy` 对两者的处置不同
   * （空数组读起来像「声明过、只是空的」），而这里要说的确实是"这一次没有额外的根"。
   */
  it('调用方没算这份时，那一格是 undefined 而不是空表', async () => {
    const extensions = await wiringOf(undefined);

    expect(rootsOf(extensions[SUBAGENT_CONFIG_KEY])).toBeUndefined();
  });

  it('子代理整块关掉时，这一格连同那块一起不装', async () => {
    const extensions = await wiringOf(ROOTS, false);

    expect(extensions[SUBAGENT_CONFIG_KEY]).toBeUndefined();
  });
});

describe('派生运行的宿主缺省可写根', () => {
  it('这台机器的缺省可写根算得出来——两个宿主在这件事上必须是同一个答案', () => {
    const defaults = defaultWritableRootsFor({
      platform: process.platform,
      homedir: '/tmp/topos-probe-home',
    });

    expect(defaults).toEqual(process.platform === 'win32' ? [] : ['/tmp/topos-probe-home']);
  });
});
