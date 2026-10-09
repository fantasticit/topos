/**
 * 派生会话的归属与执行记录入口的结构校验（G4 / U11，design §23.10）。
 *
 * 目录只装两份**合成** manifest：`fixture.plugin.one` 登记作证型记号 `alpha`，
 * `fixture.plugin.two` 登记 `beta`。宿主对派生会话的一切判断都只能来自这张目录——
 * 用例里出现的任何一种别的记号（包括产线插件真实使用的那几种）都必须被当成"无人认领"。
 */
import path from 'node:path';

import { derivedSessionIdOf, type SessionEvent } from '@topos/core';
import { openSessionLog } from '@topos/core';
import type { RunDetail } from '@topos/core/observability';
import { parseToposPluginManifest } from '@topos/plugin-contract';
import type { PluginRuntimeCatalogEntry } from '@topos/plugin-runtime';
import { describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';
import type { JsonRpcResponse } from '@/types.js';

import { openWorkspace, withHost } from './support.js';

const ONE = 'fixture.plugin.one';
const TWO = 'fixture.plugin.two';

function entryOf(id: string, derivedSessions: readonly unknown[]): PluginRuntimeCatalogEntry {
  const manifest = parseToposPluginManifest(
    JSON.stringify({
      name: id,
      version: '1.0.0',
      toposPlugin: {
        protocol: '1.0',
        runtime: { entry: 'dist/plugin.js' },
        capability: {
          key: id.replaceAll('.', '-'),
          title: '合成插件',
          description: '用于验证派生会话归属。',
          defaultEnabled: true,
          dependencies: [],
          requires: [],
          modelSlots: [],
        },
        declares: {
          tools: [],
          prompts: [],
          controls: [],
          surfaces: [],
          appActions: [],
          events: [],
          interceptors: [],
          derivedSessions,
          backgroundServices: [],
          providedSlots: [],
          consumedSlots: [],
        },
      },
    }),
  );
  return {
    manifest,
    source: 'bundled',
    nativeCapabilities: [],
    packageRoot: path.join('/', 'fixture', id),
    digest: `fixture:${id}`,
    state: 'active',
  };
}

const CATALOG = [
  entryOf(ONE, [{ mark: 'alpha', attested: true }]),
  entryOf(TWO, [{ mark: 'beta' }]),
];

function withFixtureHost<T>(run: (host: ToposHost) => Promise<T>): Promise<T> {
  return withHost(
    async (host) => {
      await openWorkspace(host);
      return await run(host);
    },
    { pluginCatalog: CATALOG },
  );
}

async function plant(host: ToposHost, sessionId: string, events: readonly SessionEvent[]) {
  const workspace = await host.workspaceOf('w1');
  await openSessionLog({ store: workspace.events, sessionId }).append(events);
}

function settled(runId: string, input: number): readonly SessionEvent[] {
  const usage = {
    inputTokens: input,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    turns: 1,
    wallMs: 1,
  };
  return [
    { type: 'run.model', runId, model: 'demo', profileId: 'p1' },
    { type: 'run.settled', runId, status: 'ok', usage, steps: 1 },
  ];
}

async function replay(host: ToposHost, params: Readonly<Record<string, string>>) {
  return await dispatchControl(host, { jsonrpc: '2.0', id: 1, method: 'session.replay', params });
}

function errorCodeOf(response: JsonRpcResponse): unknown {
  return 'error' in response ? (response.error.data as { code?: unknown } | undefined)?.code : 'ok';
}

describe('执行记录入口：读派生会话须声明来处，宿主逐项核对', () => {
  it('父会话与所属插件都对得上，照常回放', async () => {
    await withFixtureHost(async (host) => {
      const child = derivedSessionIdOf('s1', 'alpha', 'x1');
      await plant(host, child, settled('r-child', 7));

      const response = await replay(host, {
        sessionId: child,
        parentSessionId: 's1',
        ownerPluginId: ONE,
      });

      expect(errorCodeOf(response)).toBe('ok');
    });
  });

  it.each([
    ['父会话不是当前对话', { parentSessionId: 's2', ownerPluginId: ONE }],
    ['另一个插件来读这条执行记录', { parentSessionId: 's1', ownerPluginId: TWO }],
    ['不声明来处直接读派生会话', {}],
  ])('%s：拒绝', async (_label, claim) => {
    await withFixtureHost(async (host) => {
      const child = derivedSessionIdOf('s1', 'alpha', 'x1');
      await plant(host, child, settled('r-child', 7));

      expect(errorCodeOf(await replay(host, { sessionId: child, ...claim }))).toBe(
        'DERIVED_SESSION_REJECTED',
      );
    });
  });

  it('无人登记的记号即使声明了来处也拒绝——不按格式或名字猜归属', async () => {
    await withFixtureHost(async (host) => {
      const forged = derivedSessionIdOf('s1', 'zeta', 'x1');
      await plant(host, forged, settled('r-forged', 7));

      expect(
        errorCodeOf(
          await replay(host, {
            sessionId: forged,
            parentSessionId: 's1',
            ownerPluginId: 'fixture.plugin.zeta',
          }),
        ),
      ).toBe('DERIVED_SESSION_REJECTED');
    });
  });

  it('声明了来处却指向一条普通会话：拒绝', async () => {
    await withFixtureHost(async (host) => {
      await plant(host, 's9', settled('r9', 1));

      expect(
        errorCodeOf(
          await replay(host, { sessionId: 's9', parentSessionId: 's1', ownerPluginId: ONE }),
        ),
      ).toBe('DERIVED_SESSION_REJECTED');
    });
  });

  it('普通会话不声明来处照常回放（诊断页走的就是这一条）', async () => {
    await withFixtureHost(async (host) => {
      await plant(host, 's1', settled('r1', 1));

      expect(errorCodeOf(await replay(host, { sessionId: 's1' }))).toBe('ok');
    });
  });
});

describe('派生会话的用量只归到有登记者的那几条', () => {
  it('作证型给本地标识，非作证型按调用方担保，无人认领的不算', async () => {
    await withFixtureHost(async (host) => {
      await plant(host, 's1', [
        ...settled('r1', 100).slice(0, 1),
        // 作证型插件在父日志里留一条扩展事件，为它那条派生会话作证（U11）。
        {
          type: 'extension',
          extType: 'plugin.p_Zml4dHVyZQ.attest',
          payload: {},
          modelProjection: { version: 1, kind: 'none' },
          derivedSessionId: derivedSessionIdOf('s1', 'alpha', 'x1'),
        },
        ...settled('r1', 100).slice(1),
      ]);
      await plant(host, derivedSessionIdOf('s1', 'alpha', 'x1'), settled('ra', 10));
      await plant(host, derivedSessionIdOf('s1', 'beta', 'y1'), settled('rb', 20));
      await plant(host, derivedSessionIdOf('s1', 'zeta', 'z1'), settled('rz', 40));

      const response = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'run.inspect',
        params: { sessionId: 's1', runId: 'r1' },
      });
      if (!('result' in response)) {
        throw new Error(JSON.stringify(response));
      }
      const detail = response.result as RunDetail;

      expect({
        total: detail.totalTokens?.inputTokens,
        children: detail.children
          .map((child) => [child.sessionId, child.localId ?? null, child.attribution])
          .sort(),
      }).toEqual({
        total: 130,
        children: [
          ['s1--alpha-x1', 'x1', 'attested'],
          ['s1--beta-y1', null, 'caller'],
        ],
      });
    });
  });
});
