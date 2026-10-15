/**
 * **插件贡献的斜杠命令走得到界面**：发行 catalog 里已激活插件的 `app-action` 贡献 →
 * 撞名裁决 → 控制面 `plugin.commands`。
 *
 * 这份用例守的是本仓一条旧账的同一个形态：`resolvePluginCommands` 在 core 里完整、
 * 有用例、有导出，而**两个组合根一个都没调用它**——插件页上那个包好好的，用户敲
 * `/deploy` 却什么都不会发生，且没有任何一处报错。把 `control.ts` 里注册那一行删掉，
 * 或者把 `listPluginCommands` 改成回空表，这里当场红。
 *
 * **被拒的那些一并断言**：一条命令没出现在清单上，与它出现在清单上，是两种同样
 * 需要被说清楚的结局。只断言生效表的话，「装了插件、命令没出现、没有任何一处说得出
 * 为什么」这个状态是绿的。
 */
import { describe, expect, it } from 'vitest';
import { appActionContribution, type ToposPluginModule } from '@topos/plugin-node-api';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';

import { dispatchControl } from '@/control.js';
import { writeDisabledCapabilities } from '@/capability-state.js';
import type { ToposHost } from '@/host.js';

import { contributionsOf } from './plugin-contribution-fixture.js';
import { withHost } from './support.js';
import { syntheticPluginCatalog, syntheticPluginManifest } from './synthetic-plugin.js';

const RESERVATION_PLUGIN_ID = '@fixture/command-reservations';
const RESERVATION_MANIFEST = syntheticPluginManifest({
  id: RESERVATION_PLUGIN_ID,
  key: 'command-reservations',
});

/** 一个只贡献斜杠命令的目录插件。**收 `unknown`**：坏声明也要种得下去。 */
function commandPlugin(declarations: readonly unknown[]): ToposPluginModule {
  return {
    activate(registrar) {
      registrar.register('app-action', 'fixture-commands', { commands: [...declarations] });
    },
  };
}

const ACME = '@fixture/acme';
const GLOBEX = '@fixture/globex';

interface CommandPluginSeed {
  readonly id: string;
  readonly declarations: readonly unknown[];
}

/** 合成插件只保留名字；宿主不需要知道是哪一种能力占用了它。 */
function reservationPlugin(
  processNames: readonly string[],
  workspaceNames: readonly string[] = [],
): ToposPluginModule {
  return {
    activate(registrar) {
      registrar.register(
        'app-action',
        'fixture-command-reservations',
        appActionContribution({
          reservedCommandNames: () => workspaceNames,
          reservedProcessCommandNames: () => processNames,
        }),
      );
    },
  };
}

const DEPLOY = {
  name: 'deploy',
  summary: '将当前分支发布到指定环境',
  argHint: '<环境>',
  action: { kind: 'send', template: '将当前分支发布到 {args} 环境' },
};

const BRIEF = {
  name: 'brief',
  summary: '起草一份简报',
  action: { kind: 'insert', template: '请基于以下要点起草简报：' },
};

interface CommandListing {
  readonly commands: readonly {
    readonly pluginId: string;
    readonly name: string;
    readonly summary: string;
    readonly argHint?: string;
    readonly action: { readonly kind: string; readonly template: string };
  }[];
  readonly rejected: readonly {
    readonly pluginId: string;
    readonly name: string;
    readonly code: string;
    readonly reason: string;
    readonly counterparts: readonly string[];
  }[];
}

/** 用例自己种的那几个命令插件的 id。**这一份用例只看它们贡献的命令。** */
const THIRD_PARTY_IDS: readonly string[] = [ACME, GLOBEX];

function thirdPartyCommands(listing: CommandListing): CommandListing['commands'] {
  return listing.commands.filter((one) => THIRD_PARTY_IDS.includes(one.pluginId));
}

async function askCommands(host: ToposHost): Promise<CommandListing> {
  const response = await dispatchControl(host, {
    jsonrpc: '2.0',
    id: 1,
    method: 'plugin.commands',
  });
  const body = response as { result?: unknown; error?: unknown };
  if (body.error !== undefined) {
    throw new Error(`plugin.commands 报错：${JSON.stringify(body.error)}`);
  }
  return body.result as CommandListing;
}

/** 保留名插件 + 这批命令插件，一起进 catalog 与贡献表。 */
async function catalogOptions(
  plugins: readonly CommandPluginSeed[],
  reservedNames: readonly string[] = [],
  workspaceReservedNames: readonly string[] = [],
) {
  const pluginContributions = await contributionsOf([
    { id: RESERVATION_PLUGIN_ID, module: reservationPlugin(reservedNames, workspaceReservedNames) },
    ...plugins.map((one) => ({ id: one.id, module: commandPlugin(one.declarations) })),
  ]);
  const pluginCatalog = syntheticPluginCatalog([
    RESERVATION_MANIFEST,
    ...plugins.map((one) =>
      syntheticPluginManifest({ id: one.id, key: one.id.replace('@fixture/', '') }),
    ),
  ]);
  return { pluginContributions, pluginCatalog };
}

/** 装一批目录命令插件、问一次命令表。 */
async function listWith(
  plugins: readonly CommandPluginSeed[],
  reservedNames: readonly string[] = [],
  workspaceReservedNames: readonly string[] = [],
): Promise<CommandListing> {
  return withHost(
    async (host) => askCommands(host),
    await catalogOptions(plugins, reservedNames, workspaceReservedNames),
  );
}

describe('控制面：插件贡献的斜杠命令', () => {
  it('目录动作按 manifest 插件身份投影，并随能力键停用', async () => {
    const registry = createPluginContributionRegistry();
    registry.register(
      { id: RESERVATION_PLUGIN_ID, version: '1.0.0', generation: 1 },
      'app-action',
      'fixture-command',
      { commands: [BRIEF] },
    );
    await withHost(
      async (host) => {
        expect((await askCommands(host)).commands).toEqual([
          { pluginId: RESERVATION_PLUGIN_ID, ...BRIEF },
        ]);

        await writeDisabledCapabilities(host.process.docs, new Set(['command-reservations']));
        expect((await askCommands(host)).commands).toEqual([]);
      },
      {
        pluginContributions: registry,
        pluginCatalog: syntheticPluginCatalog([RESERVATION_MANIFEST]),
      },
    );
  });

  it('忽略标准目录中形状不合法的动作贡献', async () => {
    const registry = createPluginContributionRegistry();
    registry.register(
      { id: RESERVATION_PLUGIN_ID, version: '1.0.0', generation: 1 },
      'app-action',
      'invalid',
      {},
    );
    const listing = await withHost(async (host) => askCommands(host), {
      pluginContributions: registry,
      pluginCatalog: syntheticPluginCatalog([RESERVATION_MANIFEST]),
    });

    expect(listing.commands).toEqual([]);
  });

  it('装上的插件贡献的命令原样吐出来，带着提供方、参数提示与动作', async () => {
    const listing = await listWith([{ id: ACME, declarations: [DEPLOY] }]);

    expect(thirdPartyCommands(listing)).toEqual([{ pluginId: ACME, ...DEPLOY }]);
    expect(listing.rejected).toEqual([]);
  });

  it('一个命令插件都没装的机器上是两张空表，不是一次失败', async () => {
    const listing = await listWith([]);

    expect({ commands: thirdPartyCommands(listing), rejected: listing.rejected }).toEqual({
      commands: [],
      rejected: [],
    });
  });
});

describe('撞名裁决在宿主这一层做完，并把理由一起交出去', () => {
  it('两个插件撞名：两个都不装，且各留一条说得出下一步的理由', async () => {
    const listing = await listWith([
      { id: ACME, declarations: [DEPLOY] },
      { id: GLOBEX, declarations: [DEPLOY] },
    ]);

    expect(thirdPartyCommands(listing)).toEqual([]);
    expect(listing.rejected.map((one) => [one.pluginId, one.name, one.code])).toEqual([
      [ACME, 'deploy', 'plugin-conflict'],
      [GLOBEX, 'deploy', 'plugin-conflict'],
    ]);
    // 理由是**这一层唯一说得出为什么**的东西。空串等于没吐。
    for (const one of listing.rejected) {
      expect(one.reason.length).toBeGreaterThan(0);
    }
  });

  it('与其它能力保留名撞名：命令不装，其余命令照旧', async () => {
    const listing = await listWith([{ id: ACME, declarations: [DEPLOY, BRIEF] }], ['deploy']);

    expect(thirdPartyCommands(listing).map((one) => one.name)).toEqual(['brief']);
    expect(listing.rejected.map((one) => [one.name, one.code])).toEqual([
      ['deploy', 'reserved-conflict'],
    ]);
  });

  it('选择工作区后，工作区级保留名也参与同一次撞名裁决', async () => {
    const plugins = [{ id: ACME, declarations: [DEPLOY, BRIEF] }];
    const listing = await listWith(plugins, [], ['deploy']);

    const selectedListing = await withHost(
      async (host) => {
        await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 1,
          method: 'workspace.create',
          params: { workspaceId: 'w1', name: 'one' },
        });
        await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 2,
          method: 'workspace.select',
          params: { workspaceId: 'w1' },
        });
        return askCommands(host);
      },
      await catalogOptions(plugins, [], ['deploy']),
    );

    expect(thirdPartyCommands(listing).map((one) => one.name)).toEqual(['deploy', 'brief']);
    expect(thirdPartyCommands(selectedListing).map((one) => one.name)).toEqual(['brief']);
    expect(selectedListing.rejected.map((one) => [one.name, one.code])).toEqual([
      ['deploy', 'reserved-conflict'],
    ]);
  });

  it('一条坏声明只拖累它自己，同一个插件其余的命令照装', async () => {
    const listing = await listWith([
      { id: ACME, declarations: [{ name: '1bad', summary: '', action: {} }, BRIEF] },
    ]);

    expect(thirdPartyCommands(listing).map((one) => one.name)).toEqual(['brief']);
    expect(listing.rejected.map((one) => one.code)).toEqual(['invalid']);
    expect(listing.rejected[0]?.reason.length).toBeGreaterThan(0);
  });
});

/**
 * **被拒理由要指得出「对方是谁」**（design §23.6 已裁定 1）：core 的拒绝记录只带本方
 * 插件 id，界面要写出「与「〈对方〉」冲突」「已由「〈占用方〉」保留」并指向能停用的那张
 * 卡，宿主就得把对方的插件 id 一并交出去。显示名称由 App 按 catalog 解析，这里只交 id。
 */
describe('被拒记录带上冲突对方的插件 id', () => {
  it('两个插件撞名：每一条各自指向对方', async () => {
    const listing = await listWith([
      { id: ACME, declarations: [DEPLOY] },
      { id: GLOBEX, declarations: [DEPLOY] },
    ]);

    expect(listing.rejected.map((one) => [one.pluginId, one.counterparts])).toEqual([
      [ACME, [GLOBEX]],
      [GLOBEX, [ACME]],
    ]);
  });

  it('进程级保留名：指向保留该名称的插件', async () => {
    const listing = await listWith([{ id: ACME, declarations: [DEPLOY] }], ['deploy']);

    expect(listing.rejected.map((one) => one.counterparts)).toEqual([[RESERVATION_PLUGIN_ID]]);
  });

  it('工作区级保留名：同样指向保留该名称的插件', async () => {
    const plugins = [{ id: ACME, declarations: [DEPLOY] }];
    const listing = await withHost(
      async (host) => {
        await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 1,
          method: 'workspace.create',
          params: { workspaceId: 'w1', name: 'one' },
        });
        await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 2,
          method: 'workspace.select',
          params: { workspaceId: 'w1' },
        });
        return askCommands(host);
      },
      await catalogOptions(plugins, [], ['deploy']),
    );

    expect(listing.rejected.map((one) => one.counterparts)).toEqual([[RESERVATION_PLUGIN_ID]]);
  });

  it('坏声明与同一插件重复声明没有对方', async () => {
    const listing = await listWith([
      { id: ACME, declarations: [{ name: '1bad', summary: '', action: {} }, BRIEF, BRIEF] },
    ]);

    expect(listing.rejected.map((one) => [one.code, one.counterparts])).toEqual([
      ['invalid', []],
      ['plugin-conflict', []],
      ['plugin-conflict', []],
    ]);
  });
});
