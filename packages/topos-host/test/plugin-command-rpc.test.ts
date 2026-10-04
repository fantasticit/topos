/**
 * **插件贡献的斜杠命令走得到界面**：`<home>/plugins/` 里的包 → 授信 → import →
 * `registry.addSlashCommand` → 撞名裁决 → 控制面 `plugin.kernel.commands`。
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
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it, vi } from 'vitest';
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

/** 一条命令声明在插件入口里的字面量。**收 `unknown`**：坏声明也要种得下去。 */
function plantCommandPlugin(
  home: string,
  id: string,
  declarations: readonly unknown[],
  names: readonly string[],
): void {
  const root = path.join(home, 'plugins', id);
  mkdirSync(root, { recursive: true });
  writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify({
      name: id,
      version: '1.0.0',
      type: 'module',
      toposKernel: { entry: 'index.mjs', registers: { commands: [...names] } },
    }),
  );
  writeFileSync(
    path.join(root, 'index.mjs'),
    'export function activate(registry) {\n' +
      `  for (const one of ${JSON.stringify(declarations)}) {\n` +
      '    registry.addSlashCommand(one);\n' +
      '  }\n' +
      '}\n',
  );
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
  }[];
}

/**
 * 种在 `<home>/plugins/` 里的那几个包的 id。**这一份用例只看它们贡献的命令。**
 *
 * 同一张表上还有标准目录插件贡献的命令。它们不走这条链——不在盘上、不需要授信、
 * 不经 `import()`，另由插件验收用例守。把它们算进这里的断言，等于让"三方插件那条
 * 链通不通"随着标准目录又开了哪一块能力而红——那是两件事。
 */
const THIRD_PARTY_IDS: readonly string[] = ['acme', 'globex'];

function thirdPartyCommands(listing: CommandListing): CommandListing['commands'] {
  return listing.commands.filter((one) => THIRD_PARTY_IDS.includes(one.pluginId));
}

async function askCommands(host: ToposHost): Promise<CommandListing> {
  const response = await dispatchControl(host, {
    jsonrpc: '2.0',
    id: 1,
    method: 'plugin.kernel.commands',
  });
  const body = response as { result?: unknown; error?: unknown };
  if (body.error !== undefined) {
    throw new Error(`plugin.kernel.commands 报错：${JSON.stringify(body.error)}`);
  }
  return body.result as CommandListing;
}

/** 种一批插件、放行全部授信、问一次命令表。 */
async function listWith(
  seed: (home: string) => void,
  approve: (id: string) => boolean = () => true,
  reservedNames: readonly string[] = [],
  workspaceReservedNames: readonly string[] = [],
): Promise<CommandListing> {
  return withHost(async (host) => askCommands(host), {
    seed,
    pluginTrust: vi.fn(async (request: { readonly id: string }) => approve(request.id)),
    onPluginNotice: () => undefined,
    pluginContributions: await contributionsOf([
      {
        id: RESERVATION_PLUGIN_ID,
        module: reservationPlugin(reservedNames, workspaceReservedNames),
      },
    ]),
    pluginCatalog: syntheticPluginCatalog([RESERVATION_MANIFEST]),
  });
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
    const listing = await listWith((home) => {
      plantCommandPlugin(home, 'acme', [DEPLOY], ['deploy']);
    });

    expect(thirdPartyCommands(listing)).toEqual([{ pluginId: 'acme', ...DEPLOY }]);
    expect(listing.rejected).toEqual([]);
  });

  it('一个插件都没装的机器上是两张空表，不是一次失败', async () => {
    const listing = await listWith(() => undefined);

    expect({ commands: thirdPartyCommands(listing), rejected: listing.rejected }).toEqual({
      commands: [],
      rejected: [],
    });
  });

  it('没人点头的插件一条命令都贡献不出来——发现不等于加载', async () => {
    const listing = await listWith(
      (home) => {
        plantCommandPlugin(home, 'acme', [DEPLOY], ['deploy']);
      },
      () => false,
    );

    expect(thirdPartyCommands(listing)).toEqual([]);
  });
});

describe('撞名裁决在宿主这一层做完，并把理由一起交出去', () => {
  it('两个插件撞名：两个都不装，且各留一条说得出下一步的理由', async () => {
    const listing = await listWith((home) => {
      plantCommandPlugin(home, 'acme', [DEPLOY], ['deploy']);
      plantCommandPlugin(home, 'globex', [DEPLOY], ['deploy']);
    });

    expect(thirdPartyCommands(listing)).toEqual([]);
    expect(listing.rejected.map((one) => [one.pluginId, one.name, one.code])).toEqual([
      ['acme', 'deploy', 'plugin-conflict'],
      ['globex', 'deploy', 'plugin-conflict'],
    ]);
    // 理由是**这一层唯一说得出为什么**的东西。空串等于没吐。
    for (const one of listing.rejected) {
      expect(one.reason.length).toBeGreaterThan(0);
    }
  });

  it('与其它能力保留名撞名：命令不装，其余命令照旧', async () => {
    const listing = await listWith(
      (home) => {
        plantCommandPlugin(home, 'acme', [DEPLOY, BRIEF], ['deploy', 'brief']);
      },
      undefined,
      ['deploy'],
    );

    expect(thirdPartyCommands(listing).map((one) => one.name)).toEqual(['brief']);
    expect(listing.rejected.map((one) => [one.name, one.code])).toEqual([
      ['deploy', 'reserved-conflict'],
    ]);
  });

  it('选择工作区后，工作区级保留名也参与同一次撞名裁决', async () => {
    const listing = await listWith(
      (home) => {
        plantCommandPlugin(home, 'acme', [DEPLOY, BRIEF], ['deploy', 'brief']);
      },
      undefined,
      [],
      ['deploy'],
    );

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
      {
        seed: (home) => {
          plantCommandPlugin(home, 'acme', [DEPLOY, BRIEF], ['deploy', 'brief']);
        },
        pluginTrust: vi.fn(async () => true),
        onPluginNotice: () => undefined,
        pluginContributions: await contributionsOf([
          { id: RESERVATION_PLUGIN_ID, module: reservationPlugin([], ['deploy']) },
        ]),
        pluginCatalog: syntheticPluginCatalog([RESERVATION_MANIFEST]),
      },
    );

    expect(thirdPartyCommands(listing).map((one) => one.name)).toEqual(['deploy', 'brief']);
    expect(thirdPartyCommands(selectedListing).map((one) => one.name)).toEqual(['brief']);
    expect(selectedListing.rejected.map((one) => [one.name, one.code])).toEqual([
      ['deploy', 'reserved-conflict'],
    ]);
  });

  it('一条坏声明只拖累它自己，同一个插件其余的命令照装', async () => {
    const listing = await listWith((home) => {
      plantCommandPlugin(
        home,
        'acme',
        [{ name: '1bad', summary: '', action: {} }, BRIEF],
        ['brief'],
      );
    });

    expect(thirdPartyCommands(listing).map((one) => one.name)).toEqual(['brief']);
    expect(listing.rejected.map((one) => one.code)).toEqual(['invalid']);
    expect(listing.rejected[0]?.reason.length).toBeGreaterThan(0);
  });
});

describe('第二轮批准之后再问一次就能拿到新命令（拉取式，不推送）', () => {
  it('先只放行一个插件，批准另一个之后命令表跟着长出来', async () => {
    const approved = new Set(['acme']);
    await withHost(
      async (host) => {
        const before = await askCommands(host);
        expect(thirdPartyCommands(before).map((one) => one.name)).toEqual(['deploy']);

        const survey = (await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 2,
          method: 'plugin.kernel.list',
        })) as { result: { plugins: readonly { id: string; digest: string }[] } };
        const globex = survey.result.plugins.find((one) => one.id === 'globex');
        approved.add('globex');
        await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 3,
          method: 'plugin.kernel.approve',
          params: { id: 'globex', digest: globex?.digest },
        });

        const after = await askCommands(host);
        expect(
          thirdPartyCommands(after)
            .map((one) => one.name)
            .sort(),
        ).toEqual(['brief', 'deploy']);
      },
      {
        seed: (home) => {
          plantCommandPlugin(home, 'acme', [DEPLOY], ['deploy']);
          plantCommandPlugin(home, 'globex', [BRIEF], ['brief']);
        },
        pluginTrust: vi.fn(async (request: { readonly id: string }) => approved.has(request.id)),
        onPluginNotice: () => undefined,
      },
    );
  });
});
