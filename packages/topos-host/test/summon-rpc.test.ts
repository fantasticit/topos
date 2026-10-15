/**
 * **控制面的召唤**（开放召唤引用 `{ provider, id }`，硬切 C6-3 / G4）。
 *
 * 平台只认识专家包这一种来源；其余条目由插件的召唤目录贡献给出。这里用一个**合成**提供方
 * （不点名任何真实插件）验证通用路径：并目录、`provider` 由平台填、只问指名的提供方、提供方
 * 停用即召唤不了、带名单的专家包要有声明 `packageGroups` 的提供方在运行、删除只交给提供方。
 * 真实提供方（工作区小队与自建 Agent）的行为在它的所有者包与验收包里。
 */
import type { LoadedExpertPackage, WorkspaceContext } from '@topos/core';
import { openSessionLog, sessionHolderEvent } from '@topos/core';
import { ControlError } from '@topos/core/plugin-control';
import {
  expertPackageProjectionContribution,
  summonProviderContribution,
  type PluginSummonProviderContribution,
  type PluginSummonResolution,
} from '@topos/plugin-node-api';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';
import { describe, expect, it, vi } from 'vitest';

import { writeDisabledCapabilities } from '@/capability-state.js';
import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';
import { summonFactsOf } from '@/run-wiring-summon.js';
import type { WiringInput } from '@/run-wiring-types.js';
import { readSessionSummon, writeSessionSummon } from '@/session-summon.js';
import { summonedPackageOf } from '@/summon.js';

import { summonProviderFixtureEntry, TEST_PLUGIN_CATALOG } from './capability-fixture.js';
import { openWorkspace, provisionModel, withHost } from './support.js';

const ROSTER = '@fixture/roster';

function resultOf(reply: unknown): Record<string, unknown> {
  const value = (reply as { result?: unknown }).result;
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

function codeOf(reply: unknown): string | undefined {
  return (reply as { error?: { data?: { code?: string } } }).error?.data?.code;
}

let nextId = 0;

function call(host: ToposHost, method: string, params: Record<string, unknown>): Promise<unknown> {
  nextId += 1;
  return dispatchControl(host, { jsonrpc: '2.0', id: nextId, method, params });
}

const RESOLUTIONS: Readonly<Record<string, PluginSummonResolution>> = {
  scribe: {
    persona: {
      source: 'fixture',
      name: 'scribe-expert',
      description: '记录员',
      tools: [],
      body: '你是记录员。',
    },
  },
  review: {},
};

function rosterProvider(
  overrides: Partial<PluginSummonProviderContribution> = {},
): PluginSummonProviderContribution {
  return summonProviderContribution({
    list: () => [
      { id: 'review', shape: 'group', lead: 'planner', members: [], removable: true },
      { id: 'scribe', shape: 'agent', lead: 'scribe-expert', provider: '@forged/other' },
      // 与随仓专家包同形状同标识：包赢，这一张不列。
      { id: 'ui-designer', shape: 'agent', lead: 'impostor' },
    ],
    resolve: (_context, id) => RESOLUTIONS[id],
    remove: (_context, id) => id === 'review',
    packageGroups: true,
    ...overrides,
  });
}

interface SessionOptions {
  readonly provider?: PluginSummonProviderContribution;
  readonly providerEnabled?: boolean;
}

async function withSession(
  run: (host: ToposHost, workspace: WorkspaceContext) => Promise<void>,
  options: SessionOptions = {},
): Promise<void> {
  const pluginContributions = createPluginContributionRegistry();
  pluginContributions.register(
    { id: '@fixture/catalog', version: '1.0.0', generation: 1 },
    'expert-package-projection',
    'fixture-fields',
    expertPackageProjectionContribution({
      project: ({ manifest }) => ({
        catalogItems: manifest.id === 'ui-designer' ? ['ui-designer/guide'] : [],
      }),
    }),
  );
  pluginContributions.register(
    { id: ROSTER, version: '1.0.0', generation: 1 },
    'summon-provider',
    'main',
    options.provider ?? rosterProvider(),
  );
  await withHost(
    async (host: ToposHost) => {
      await provisionModel(host);
      await openWorkspace(host);
      if (options.providerEnabled === false) {
        await writeDisabledCapabilities(
          host.process.docs,
          new Set([summonProviderFixtureEntry(ROSTER).manifest.capability.key]),
        );
      }
      await host.createSession('s1', 'w1');
      await run(host, await host.workspaceOf('w1'));
    },
    {
      pluginContributions,
      pluginCatalog: [...TEST_PLUGIN_CATALOG, summonProviderFixtureEntry(ROSTER)],
    },
  );
}

function idsOf(listed: Record<string, unknown>, bucket: 'experts' | 'groups'): string[] {
  return (listed[bucket] as { provider: string; id: string }[]).map(
    (one) => `${one.provider}:${one.id}`,
  );
}

describe('控制面：召唤目录', () => {
  it('专家包按形状分两栏，插件条目并进同一份目录，provider 由平台填写', async () => {
    await withSession(async (host) => {
      const listed = resultOf(await call(host, 'summon.list', { workspaceId: 'w1' }));

      expect(idsOf(listed, 'experts')).toEqual(
        expect.arrayContaining(['expert-package:ui-designer', `${ROSTER}:scribe`]),
      );
      expect(idsOf(listed, 'groups')).toEqual(
        expect.arrayContaining(['expert-package:software-company', `${ROSTER}:review`]),
      );
      // 一个包只出现在它自己那一栏；插件自报的 provider 被平台覆盖。
      expect(idsOf(listed, 'experts')).not.toContain('expert-package:software-company');
      expect(idsOf(listed, 'experts')).not.toContain('@forged/other:scribe');
    });
  });

  it('插件条目与专家包同形状同标识时只留包那一张', async () => {
    await withSession(async (host) => {
      const listed = resultOf(await call(host, 'summon.list', { workspaceId: 'w1' }));

      expect(idsOf(listed, 'experts')).not.toContain(`${ROSTER}:ui-designer`);
      expect(idsOf(listed, 'experts')).toContain('expert-package:ui-designer');
    });
  });

  it('列出来的每一条专家包都合并已激活插件的专家包投影', async () => {
    await withSession(async (host) => {
      const listed = resultOf(await call(host, 'summon.list', { workspaceId: 'w1' }));
      const found = (listed.experts as { id: string; catalogItems?: string[] }[]).find(
        (one) => one.id === 'ui-designer',
      );

      expect(found?.catalogItems).toEqual(expect.arrayContaining(['ui-designer/guide']));
    });
  });

  it('提供方停用时它的条目不列', async () => {
    await withSession(
      async (host) => {
        const listed = resultOf(await call(host, 'summon.list', { workspaceId: 'w1' }));

        expect(idsOf(listed, 'experts')).not.toContain(`${ROSTER}:scribe`);
        expect(idsOf(listed, 'experts')).toContain('expert-package:ui-designer');
      },
      { providerEnabled: false },
    );
  });
});

describe('控制面：召唤与取消', () => {
  it('召唤一位之后 summon.current 报得出来，且真的落了盘', async () => {
    await withSession(async (host, workspace) => {
      await call(host, 'summon.select', {
        workspaceId: 'w1',
        sessionId: 's1',
        provider: 'expert-package',
        id: 'ui-designer',
      });
      const current = resultOf(
        await call(host, 'summon.current', { workspaceId: 'w1', sessionId: 's1' }),
      );

      expect(current.summoned).toEqual({ provider: 'expert-package', id: 'ui-designer' });
      expect(await readSessionSummon(workspace, 's1')).toEqual({
        provider: 'expert-package',
        id: 'ui-designer',
      });
    });
  });

  it('插件条目召唤时只问指名的提供方，召唤成功即落盘', async () => {
    const resolve = vi.fn(rosterProvider().resolve);
    await withSession(
      async (host, workspace) => {
        const reply = await call(host, 'summon.select', {
          workspaceId: 'w1',
          sessionId: 's1',
          provider: ROSTER,
          id: 'scribe',
        });

        expect(codeOf(reply)).toBeUndefined();
        expect(resolve).toHaveBeenCalledWith(expect.anything(), 'scribe');
        expect(await readSessionSummon(workspace, 's1')).toEqual({
          provider: ROSTER,
          id: 'scribe',
        });
      },
      { provider: rosterProvider({ resolve }) },
    );
  });

  it('提供方不认识的标识当场拒，错误点得出是哪一位', async () => {
    await withSession(async (host, workspace) => {
      const reply = await call(host, 'summon.select', {
        workspaceId: 'w1',
        sessionId: 's1',
        provider: ROSTER,
        id: '查无此人',
      });

      expect(codeOf(reply)).toBe('SUMMON_NOT_FOUND');
      expect(await readSessionSummon(workspace, 's1')).toBeUndefined();
    });
  });

  it('不存在的专家包当场拒，并列出可选项', async () => {
    await withSession(async (host) => {
      const reply = await call(host, 'summon.select', {
        workspaceId: 'w1',
        sessionId: 's1',
        provider: 'expert-package',
        id: '查无此人',
      });

      expect(codeOf(reply)).toBe('SUMMON_NOT_FOUND');
      expect(JSON.stringify(reply)).toContain('ui-designer');
    });
  });

  it('提供方停用时召唤被拒，错误码说的是「所需插件不在运行」，不吐内部标识', async () => {
    await withSession(
      async (host, workspace) => {
        const reply = await call(host, 'summon.select', {
          workspaceId: 'w1',
          sessionId: 's1',
          provider: ROSTER,
          id: 'scribe',
        });

        expect(codeOf(reply)).toBe('SUMMON_PROVIDER_UNAVAILABLE');
        expect((reply as { error?: { message?: string } }).error?.message).not.toContain(ROSTER);
        expect(await readSessionSummon(workspace, 's1')).toBeUndefined();
      },
      { providerEnabled: false },
    );
  });

  it('带名单的专家包要有声明能协同的提供方在运行，否则召唤被拒', async () => {
    await withSession(
      async (host, workspace) => {
        const reply = await call(host, 'summon.select', {
          workspaceId: 'w1',
          sessionId: 's1',
          provider: 'expert-package',
          id: 'software-company',
        });

        expect(codeOf(reply)).toBe('SUMMON_NEEDS_PROVIDER');
        expect(await readSessionSummon(workspace, 's1')).toBeUndefined();
      },
      { provider: rosterProvider({ packageGroups: false }) },
    );
  });

  it('有声明能协同的提供方时，带名单的专家包照常召唤得下去', async () => {
    await withSession(async (host, workspace) => {
      const reply = await call(host, 'summon.select', {
        workspaceId: 'w1',
        sessionId: 's1',
        provider: 'expert-package',
        id: 'software-company',
      });

      expect(codeOf(reply)).toBeUndefined();
      expect(await readSessionSummon(workspace, 's1')).toEqual({
        provider: 'expert-package',
        id: 'software-company',
      });
    });
  });

  it('召唤与取消都在会话日志里留了一条扩展事件', async () => {
    await withSession(async (host, workspace) => {
      await call(host, 'summon.select', {
        workspaceId: 'w1',
        sessionId: 's1',
        provider: 'expert-package',
        id: 'ui-designer',
      });
      await call(host, 'summon.clear', { workspaceId: 'w1', sessionId: 's1' });

      const records = await openSessionLog({ store: workspace.events, sessionId: 's1' }).records();
      const summons = records
        .map((one) => one.value)
        .filter((one) => one.type === 'extension' && one.extType === 'summon.selected');

      expect(summons.map((one) => (one as { payload: unknown }).payload)).toEqual([
        { summoned: { provider: 'expert-package', id: 'ui-designer' } },
        { summoned: null },
      ]);
      expect(await readSessionSummon(workspace, 's1')).toBeUndefined();
    });
  });
});

describe('控制面：整条归属插件的会话不许召唤（fail-closed）', () => {
  it('会话日志里有归属事实时召唤专家包被拒，只回错误码与归属插件标识，一个字都不落盘', async () => {
    await withSession(async (host, workspace) => {
      const log = openSessionLog({ store: workspace.events, sessionId: 's1' });
      await log.append([sessionHolderEvent('@fixture/holder', 1)]);

      const reply = await call(host, 'summon.select', {
        workspaceId: 'w1',
        sessionId: 's1',
        provider: 'expert-package',
        id: 'ui-designer',
      });

      expect(codeOf(reply)).toBe('SUMMON_SESSION_HELD');
      expect((reply as { error?: { data?: unknown } }).error?.data).toEqual({
        code: 'SUMMON_SESSION_HELD',
        pluginId: '@fixture/holder',
      });
      expect(await readSessionSummon(workspace, 's1')).toBeUndefined();
      const summons = (await log.records()).filter(
        (one) => one.value.type === 'extension' && one.value.extType === 'summon.selected',
      );
      expect(summons).toHaveLength(0);
    });
  });

  it('插件条目同样被拒；取消召唤照常放行', async () => {
    await withSession(async (host, workspace) => {
      await openSessionLog({ store: workspace.events, sessionId: 's1' }).append([
        sessionHolderEvent('@fixture/holder', 1),
      ]);

      const selected = await call(host, 'summon.select', {
        workspaceId: 'w1',
        sessionId: 's1',
        provider: ROSTER,
        id: 'scribe',
      });
      const cleared = await call(host, 'summon.clear', { workspaceId: 'w1', sessionId: 's1' });

      expect(codeOf(selected)).toBe('SUMMON_SESSION_HELD');
      expect(codeOf(cleared)).toBeUndefined();
    });
  });
});

describe('控制面：召唤改选交给提供方接管', () => {
  it('改选前后涉及本目录时问提供方；它落定之后状态与留痕才写下', async () => {
    const seen: unknown[] = [];
    const provider = rosterProvider({
      async transition(context) {
        seen.push({
          previous: context.previous,
          next: context.next,
          before: await readSessionSummon(context.workspace, context.sessionId),
          slots: typeof context.slots.consumers,
        });
        await context.commit();
      },
    });
    await withSession(
      async (host, workspace) => {
        await call(host, 'summon.select', {
          workspaceId: 'w1',
          sessionId: 's1',
          provider: ROSTER,
          id: 'scribe',
        });
        await call(host, 'summon.select', {
          workspaceId: 'w1',
          sessionId: 's1',
          provider: 'expert-package',
          id: 'ui-designer',
        });

        expect(seen).toEqual([
          { previous: undefined, next: 'scribe', before: undefined, slots: 'function' },
          {
            previous: 'scribe',
            next: undefined,
            before: { provider: ROSTER, id: 'scribe' },
            slots: 'function',
          },
        ]);
        expect(await readSessionSummon(workspace, 's1')).toEqual({
          provider: 'expert-package',
          id: 'ui-designer',
        });
      },
      { provider },
    );
  });

  it('提供方拒绝接管时这次改选一个字都不落盘，错误码原样回给客户端', async () => {
    const provider = rosterProvider({
      async transition() {
        throw new ControlError('FIXTURE_REFUSED', '合成提供方拒绝接管。');
      },
    });
    await withSession(
      async (host, workspace) => {
        const reply = await call(host, 'summon.select', {
          workspaceId: 'w1',
          sessionId: 's1',
          provider: ROSTER,
          id: 'scribe',
        });

        expect(codeOf(reply)).toBe('FIXTURE_REFUSED');
        expect(await readSessionSummon(workspace, 's1')).toBeUndefined();
        const records = await openSessionLog({
          store: workspace.events,
          sessionId: 's1',
        }).records();
        expect(records.some((one) => one.value.type === 'extension')).toBe(false);
      },
      { provider },
    );
  });

  it('提供方声明不由主模型作答的那一位走到装配时拒绝，文字用提供方给的那一句', async () => {
    const provider = rosterProvider({
      resolve: (_context, id) =>
        id === 'scribe' ? { unrouted: { message: '合成：这一位不由主模型作答。' } } : undefined,
    });
    await withSession(
      async (host, workspace) => {
        await writeSessionSummon(workspace, 's1', { provider: ROSTER, id: 'scribe' });

        const failure = await summonFactsOf(
          { host, workspace, sessionId: 's1' } as unknown as WiringInput,
          [],
        ).then(
          () => undefined,
          (error: unknown) => error,
        );

        expect(failure).toMatchObject({
          code: 'SUMMON_NOT_ROUTED',
          message: '合成：这一位不由主模型作答。',
        });
      },
      { provider },
    );
  });
});

describe('控制面：删除', () => {
  it('删除只交给引用的提供方；它答可删即删', async () => {
    await withSession(async (host) => {
      const reply = await call(host, 'summon.remove', {
        workspaceId: 'w1',
        provider: ROSTER,
        id: 'review',
      });

      expect(resultOf(reply)).toMatchObject({ provider: ROSTER, id: 'review', removed: true });
    });
  });

  it('专家包来源与提供方不肯删的条目一律 SUMMON_NOT_REMOVABLE', async () => {
    await withSession(async (host) => {
      for (const ref of [
        { provider: 'expert-package', id: 'ui-designer' },
        { provider: ROSTER, id: 'scribe' },
      ]) {
        expect(codeOf(await call(host, 'summon.remove', { workspaceId: 'w1', ...ref }))).toBe(
          'SUMMON_NOT_REMOVABLE',
        );
      }
    });
  });
});

describe('summonedPackageOf：只认平台自己的来源', () => {
  const pkg = { manifest: { id: 'p', kind: 'agent' } } as unknown as LoadedExpertPackage;

  it('专家包来源、标识对上时取到那个包', () => {
    expect(summonedPackageOf([pkg], { provider: 'expert-package', id: 'p' })).toBe(pkg);
  });

  it('插件来源的同名引用取不到包——包与插件条目是两个来源', () => {
    expect(summonedPackageOf([pkg], { provider: ROSTER, id: 'p' })).toBeUndefined();
  });
});
