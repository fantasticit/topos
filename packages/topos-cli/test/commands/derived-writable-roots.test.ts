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
import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { defaultWritableRootsFor } from '@topos/core/deploy';
import {
  capturePluginContributionGenerationSnapshot,
  createPluginContributionRegistry,
} from '@topos/plugin-runtime';
import {
  agentExtensionContribution,
  promptContribution,
  toolExtensionContribution,
} from '@topos/plugin-node-api';
import { SUBAGENT_CONFIG_KEY, subagentRunContribution } from '@topos/plugin-subagent';
import { TEAM_CONFIG_KEY } from '@topos/plugin-team';
import { workRunContribution } from '@topos/plugin-work';

import { runCli } from '@/cli.js';
import { ENV_KEYS } from '@/commands/config.js';
import { createInProcessConnector } from '@/commands/connect.js';
import { pluginWiringOf } from '@/commands/runtime-plugin-wiring.js';
import { openProcess, openWorkspace } from '@/commands/runtime.js';
import { workspaceCatalogPromptProjection } from '@/commands/runtime-scopes.js';

import { fakeModel, makeHome, saysTurn } from '../fixtures/agent-home.js';
import type { TempHome } from '../fixtures/agent-home.js';
import { subagentPluginContributions } from '../fixtures/plugin-contributions.js';

const FIXED_TS = 1_700_000_000_000;
const SILENT = { out: () => undefined, err: () => undefined };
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

/** 跑完一轮 CLI 之后，那个工作区的沙箱根。 */
async function workspaceRootOf(
  made: TempHome,
  env: Readonly<Record<string, string>>,
): Promise<string> {
  const workspace = await openWorkspace(openProcess({ home: made.home, env }), {
    userId: 'local',
    workspaceId: 'default',
    createIfMissing: false,
  });
  return workspace.scope.root;
}

/** 装配一次，只关心 `extensions` 那几格。专家与工具面在这条用例里都不参与判定。 */
async function wiringOf(
  extra: Readonly<Record<string, string>>,
  derivedWritableRoots:
    | { readonly readOnly: readonly string[]; readonly workspaceWrite: readonly string[] }
    | undefined,
  team?: unknown,
): Promise<Readonly<Record<string, unknown>>> {
  const { made, env } = home(extra);
  const workspace = await openWorkspace(openProcess({ home: made.home, env }), {
    userId: 'local',
    workspaceId: 'default',
    createIfMissing: true,
  });
  const materialized = await subagentRunContribution().materialize({
    workspace,
    experts: workspace.experts,
    expertPackages: [],
    model: {},
    policy: {},
    ...(derivedWritableRoots === undefined
      ? {}
      : { delegatedWritableRootsByMode: derivedWritableRoots }),
  });
  const workMaterialized = await workRunContribution().materialize({
    workspace,
    experts: workspace.experts,
    expertPackages: [],
    model: {},
    policy: {},
  });
  const pluginRun =
    extra[ENV_KEYS.subagent] === '0'
      ? {
          extensions: workMaterialized.extensions ?? {},
          promptVars: {},
          promptFlags: {},
          optionalExpertToolNames: [],
        }
      : {
          extensions: { ...workMaterialized.extensions, ...materialized.extensions },
          promptVars: materialized.promptVars ?? {},
          promptFlags: {},
          optionalExpertToolNames: materialized.optionalExpertToolNames ?? [],
        };
  const wiring = pluginWiringOf(
    workspace,
    team as never,
    pluginRun,
    [],
    { modelBindings: { resolve: () => undefined } },
    {},
    derivedWritableRoots,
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
  const wiring = pluginWiringOf(
    workspace,
    undefined,
    { extensions: {}, promptVars: {}, promptFlags: {}, optionalExpertToolNames: [] },
    [],
    { modelBindings: { resolve: () => undefined } },
    {},
    undefined,
    registry,
    new Set(),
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

  it('插件声明并覆盖组合根传入的保留标志时拒绝本轮', async () => {
    const flagName = 'platformReserved';
    const { made, env } = home();
    const registry = createPluginContributionRegistry();
    const owner = { id: '@fixture/flag-takeover', version: '1.0.0', generation: 1 };
    registry.register(
      owner,
      'prompt',
      'takeover',
      promptContribution({ dir: '/tmp/flag-takeover', flagNames: [flagName] }),
    );
    const workspace = await openWorkspace(openProcess({ home: made.home, env }), {
      userId: 'local',
      workspaceId: 'default',
      createIfMissing: true,
      pluginContributions: registry,
      pluginPromptFlags: { [flagName]: false },
    });

    expect(() =>
      pluginWiringOf(
        workspace,
        undefined,
        {
          extensions: {},
          promptVars: {},
          promptFlags: {},
          optionalExpertToolNames: [],
        },
        [],
        { modelBindings: { resolve: () => undefined } },
        { [flagName]: false },
        undefined,
        registry,
        new Set([owner.id]),
        workspaceCatalogPromptProjection(workspace),
      ),
    ).toThrow(expect.objectContaining({ code: 'PLUGIN_PROMPT_FLAG_OWNER_CONFLICT' }));
  });

  it('同一工作区撤销冲突 owner 后下一轮恢复，不让未接纳声明污染快照', async () => {
    const flagName = 'platformReserved';
    const { made, env } = home();
    const registry = createPluginContributionRegistry();
    const owner = { id: '@fixture/flag-revoked', version: '1.0.0', generation: 1 };
    const revoke = registry.register(
      owner,
      'prompt',
      'takeover',
      promptContribution({ dir: '/tmp/flag-revoked', flagNames: [flagName] }),
    );
    const workspace = await openWorkspace(openProcess({ home: made.home, env }), {
      userId: 'local',
      workspaceId: 'default',
      createIfMissing: true,
      pluginContributions: registry,
      pluginPromptFlags: { [flagName]: false },
    });
    const wiring = (enabledPluginIds: ReadonlySet<string> = new Set([owner.id])) =>
      pluginWiringOf(
        workspace,
        undefined,
        { extensions: {}, promptVars: {}, promptFlags: {}, optionalExpertToolNames: [] },
        [],
        { modelBindings: { resolve: () => undefined } },
        { [flagName]: false },
        undefined,
        registry,
        enabledPluginIds,
        workspaceCatalogPromptProjection(workspace),
      );

    expect(() => wiring()).toThrow(
      expect.objectContaining({ code: 'PLUGIN_PROMPT_FLAG_OWNER_CONFLICT' }),
    );
    revoke();

    expect(wiring(new Set()).promptContext?.flags?.[flagName]).toBe(false);
  });

  it('残留 Team 配置不能让 enabled 集合已排除的 owner 复活四个投影面', async () => {
    const { made, env } = home();
    const registry = createPluginContributionRegistry();
    const owner = { id: '@fixture/team-owner', version: '1.0.0', generation: 1 };
    registry.register(
      owner,
      'tool',
      'team_probe',
      toolExtensionContribution(() => []),
    );
    registry.register(
      owner,
      'interceptor',
      'team_probe',
      agentExtensionContribution(() => ({})),
    );
    registry.register(
      owner,
      'prompt',
      'team_probe',
      promptContribution({ dir: '/tmp/team-prompt', flagNames: ['teamLeader', 'teamAdmin'] }),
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
      promptContribution({ dir: '/tmp/late-prompt', flagNames: ['teamLeader'] }),
    );
    const disabledSnapshot = capturePluginContributionGenerationSnapshot(registry, new Set());

    const wiring = pluginWiringOf(
      workspace,
      {
        config: { name: '残留团队', charter: '只用于验证目录裁决。', members: [] },
        actor: { team: '残留团队', role: 'lead' },
      } as never,
      { extensions: {}, promptVars: {}, promptFlags: {}, optionalExpertToolNames: [] },
      [],
      { modelBindings: { resolve: () => undefined } },
      {},
      undefined,
      disabledSnapshot.registry,
      new Set(),
      workspaceCatalogPromptProjection(workspace),
    );

    expect(wiring.extensions?.[TEAM_CONFIG_KEY]).toBeDefined();
    expect(wiring.toolExtensions).toHaveLength(0);
    expect(wiring.agentExtensions).toEqual([]);
    expect(wiring.promptContext?.flags).toMatchObject({ teamLeader: false, teamAdmin: false });
    expect(wiring.promptContext?.vars).not.toHaveProperty('teamName');

    const takeover = capturePluginContributionGenerationSnapshot(registry, new Set([lateOwner.id]));
    expect(() =>
      pluginWiringOf(
        workspace,
        undefined,
        { extensions: {}, promptVars: {}, promptFlags: {}, optionalExpertToolNames: [] },
        [],
        { modelBindings: { resolve: () => undefined } },
        {},
        undefined,
        takeover.registry,
        new Set([lateOwner.id]),
        workspaceCatalogPromptProjection(workspace),
      ),
    ).toThrow(expect.objectContaining({ code: 'PLUGIN_PROMPT_FLAG_OWNER_CONFLICT' }));
  });

  it('子代理那一格拿到了这次算好的可写根——不给它，子代理连 npm install 都跑不了', async () => {
    const extensions = await wiringOf({}, ROOTS);

    expect(rootsOf(extensions[SUBAGENT_CONFIG_KEY])).toEqual(ROOTS);
  });

  /**
   * **不给就是 `undefined`，不是空表。** `resolveSandboxPolicy` 对两者的处置不同
   * （空数组读起来像「声明过、只是空的」），而这里要说的确实是"这一次没有额外的根"。
   */
  it('调用方没算这份时，那一格是 undefined 而不是空表', async () => {
    const extensions = await wiringOf({}, undefined);

    expect(rootsOf(extensions[SUBAGENT_CONFIG_KEY])).toBeUndefined();
  });

  it('子代理整块关掉时，这一格连同那块一起不装', async () => {
    const extensions = await wiringOf({ [ENV_KEYS.subagent]: '0' }, ROOTS);

    expect(extensions[SUBAGENT_CONFIG_KEY]).toBeUndefined();
  });

  /**
   * 成员那一侧同一份。这个宿主今天没有工作项执行体、因而不真的起成员，但**配置该是
   * 对的那一份**——等哪天接上执行体，缺的那一格不会有任何一处提醒。
   */
  it('团队那一格也拿到了同一份，且团队本身的其余配置没被覆盖掉', async () => {
    const extensions = await wiringOf({}, ROOTS, {
      config: { name: '调研组', charter: '把事情查清楚。', members: [] },
      actor: { team: '调研组', role: 'lead' },
    });

    const team = extensions[TEAM_CONFIG_KEY] as { readonly config?: { readonly name?: string } };
    expect(rootsOf(team)).toEqual(ROOTS);
    expect(team.config?.name).toBe('调研组');
  });
});

/**
 * **接线那一段自己也要被测到。**
 *
 * 上面几条守的是"值到了配置里"，而算这份值的 `derivedWritableRootsOf` 在
 * `runtime-capabilities.ts` 里、不导出。少了这一组，把那次调用整个删掉照样全绿——
 * 本仓 `orphanJobsOf` 那次栽的正是这个坑（有实现、有用例、有导出，全仓零调用者）。
 *
 * 这里用不含 Artifact 的真实 Subagent fixture 守反向：需要派生根不等于平台可以猜出
 * 任一插件的领域落点。官方 Artifact owner 的正向 Wire 在独立 acceptance 包。
 */
describe('真跑一轮命令行，落点只来自启用 owner', () => {
  it('Subagent 需要派生根但 Artifact 缺席时，不创建 out 与 drafts', async () => {
    const { made, env } = home();
    const model = fakeModel([saysTurn('好')]);
    const pluginContributions = await subagentPluginContributions();

    await runCli(['run', '干点活', '--session', 'sess-roots'], SILENT, {
      env,
      now: () => FIXED_TS,
      connect: createInProcessConnector({
        modelTransport: model,
        now: () => FIXED_TS,
        pluginContributions,
      }),
    });

    const root = await workspaceRootOf(made, env);
    expect(fs.existsSync(path.join(root, 'out'))).toBe(false);
    expect(fs.existsSync(path.join(root, 'drafts'))).toBe(false);
  });

  /**
   * **两块都没装就一个目录都不建**：这条接线有副作用，而一次既不派子代理、也没有
   * 团队的运行凭空多出两个空目录，是一件对着用户的工作区解释不了的事。
   */
  it('子代理与团队都关掉时，不凭空建出那两个目录', async () => {
    const { made, env } = home({ [ENV_KEYS.subagent]: '0' });
    const model = fakeModel([saysTurn('好')]);

    await runCli(['run', '干点活', '--session', 'sess-noroots'], SILENT, {
      env,
      now: () => FIXED_TS,
      connect: createInProcessConnector({ modelTransport: model, now: () => FIXED_TS }),
    });

    const root = await workspaceRootOf(made, env);
    expect(fs.existsSync(path.join(root, 'out'))).toBe(false);
    expect(fs.existsSync(path.join(root, 'drafts'))).toBe(false);
  });

  it('Work 关掉后 Subagent 被 required closure 剔除，不再凭环境开关建目录', async () => {
    const { made, env } = home({ [ENV_KEYS.work]: '0' });
    const model = fakeModel([saysTurn('好')]);
    const pluginContributions = await subagentPluginContributions();

    await runCli(['run', '干点活', '--session', 'sess-work-off'], SILENT, {
      env,
      now: () => FIXED_TS,
      connect: createInProcessConnector({
        modelTransport: model,
        now: () => FIXED_TS,
        pluginContributions,
      }),
    });

    const root = await workspaceRootOf(made, env);
    expect(fs.existsSync(path.join(root, 'out'))).toBe(false);
    expect(fs.existsSync(path.join(root, 'drafts'))).toBe(false);
  });

  /**
   * 第 2 部分是**这台机器上的缺省**（非 Windows 上是 `$HOME`），不是父运行那一份。
   * 少了它就是那个 `EPERM`；靠继承拿它则会把宿主可能放宽过的那份一并带下去。
   */
  it('这台机器的缺省可写根算得出来——两个宿主在这件事上必须是同一个答案', () => {
    const defaults = defaultWritableRootsFor({
      platform: process.platform,
      homedir: '/tmp/topos-probe-home',
    });

    expect(defaults).toEqual(process.platform === 'win32' ? [] : ['/tmp/topos-probe-home']);
  });
});
