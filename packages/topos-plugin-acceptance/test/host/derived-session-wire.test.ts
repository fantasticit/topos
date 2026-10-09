/**
 * 派生会话身份的 Wire（G4 / U11，design §23.10）：**真实发行目录 → 宿主归属 → 列表、回放、用量**。
 *
 * 宿主不再 import 子代理与团队两个包去认它们的会话；归属只来自目录里两份 manifest 的
 * `declares.derivedSessions`。这里用两个插件**自己的**标识生成函数（产线上开子会话用的正是它们）
 * 种下日志，再从控制面看三件事：
 *
 *  1. 列表：两种派生会话都不进任务列表，父会话照常在；
 *  2. 执行记录入口：声明对了来处才回放得出来，换个插件来读、换个父会话、不声明，一律拒绝；
 *  3. 用量：作证型（子代理）按作证精确归属，非作证型（成员）按调用方担保。
 *
 * 最后一组把子代理与团队从目录里拿掉：同一批标识必须**没有任何归属**——宿主若按插件名或
 * 记号字面量回落去认，这一组会红。
 */
import { openSessionLog } from '@topos/core';
import type { SessionEvent } from '@topos/core';
import type { RunDetail, SessionReplay } from '@topos/core/observability';
import {
  childSessionIdOf,
  renderSubagentReport,
  SUBAGENT_PLUGIN_ID,
  subagentReportEvent,
} from '@topos/plugin-subagent';
import { memberSessionIdOf } from '@topos/plugin-team';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';
import type { HostSession, JsonRpcResponse } from '@/types.js';

import { openWorkspace, withHost as platformWithHost } from '@host-test/support.js';

import {
  startOfficialPluginRuntimeFixture,
  type OfficialPluginRuntimeFixture,
} from '../fixtures/official-plugin-runtime.js';

const TEAM_PLUGIN_ID = '@topos/plugin-team';

let owners: OfficialPluginRuntimeFixture;

beforeAll(async () => {
  owners = await startOfficialPluginRuntimeFixture(
    new Set(['@topos/plugin-work', '@topos/plugin-subagent', '@topos/plugin-team']),
  );
});

afterAll(async () => {
  await owners?.dispose();
});

type Catalog = OfficialPluginRuntimeFixture['host']['catalog'];

/** 完整目录：子代理与团队都在。 */
const full = (): Catalog => owners.host.catalog;
/**
 * 同一次激活的目录，但拿掉子代理与团队两条：宿主眼里它们**没有安装**。同进程里不能再起第二个
 * 运行时（模型可见投影是进程级登记，重复激活 Work 会撞），而归属只读目录，这样足以证明宿主
 * 不靠别的东西认领。
 */
const withoutOwners = (): Catalog =>
  owners.host.catalog.filter(
    (entry) => entry.manifest.id !== SUBAGENT_PLUGIN_ID && entry.manifest.id !== TEAM_PLUGIN_ID,
  );

function withHost<T>(catalog: () => Catalog, run: (host: ToposHost) => Promise<T>): Promise<T> {
  return platformWithHost(
    async (host) => {
      await openWorkspace(host);
      return await run(host);
    },
    { pluginCatalog: catalog(), pluginContributions: owners.host.registry },
  );
}

function usageOf(input: number) {
  return {
    inputTokens: input,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    turns: 1,
    wallMs: 1,
  };
}

function okRun(runId: string, input: number): readonly SessionEvent[] {
  return [
    { type: 'run.model', runId, model: 'demo', profileId: 'p1' },
    { type: 'user.message', text: '开始' },
    { type: 'run.settled', runId, status: 'ok', usage: usageOf(input), steps: 1 },
  ];
}

async function plant(host: ToposHost, sessionId: string, events: readonly SessionEvent[]) {
  const workspace = await host.workspaceOf('w1');
  await openSessionLog({ store: workspace.events, sessionId }).append(events);
}

function call(host: ToposHost, method: string, params: Record<string, unknown>) {
  return dispatchControl(host, { jsonrpc: '2.0', id: 1, method, params });
}

function resultOf<T>(response: JsonRpcResponse): T {
  if (!('result' in response)) {
    throw new Error(`RPC 失败：${JSON.stringify(response)}`);
  }
  return response.result as T;
}

function codeOf(response: JsonRpcResponse): unknown {
  return 'error' in response ? (response.error.data as { code?: unknown } | undefined)?.code : 'ok';
}

const PARENT = 's1';
const CHILD = childSessionIdOf(PARENT, 'sa-9');
const MEMBER = memberSessionIdOf(PARENT, '撰稿', 'k1');

/** 子代理插件落进父日志的那条报告事件（真实生产者，内联封存作证 `derivedSessionId`）。 */
function reportOf(parentSessionId: string, subagentId: string): SessionEvent {
  return subagentReportEvent({
    payload: {
      text: renderSubagentReport({ id: subagentId, status: 'completed', summary: '完成' }),
      subagentId,
      status: 'completed',
      expert: 'e',
    },
    childSessionId: childSessionIdOf(parentSessionId, subagentId),
  });
}

/** 父会话里那一次运行派出一个子代理（作证）并让一位成员干了一项。 */
async function plantFamily(host: ToposHost): Promise<void> {
  await plant(host, PARENT, [
    ...okRun('r1', 100).slice(0, 2),
    reportOf(PARENT, 'sa-9'),
    ...okRun('r1', 100).slice(2),
  ]);
  await plant(host, CHILD, okRun('r1-sub-sa-9', 7));
  await plant(host, MEMBER, okRun('r-member', 20));
}

describe('真实目录下的派生会话', () => {
  it('子代理与成员两种派生会话都不进任务列表，父会话照常在', async () => {
    await withHost(full, async (host) => {
      await plantFamily(host);

      const listed = resultOf<readonly HostSession[]>(
        await call(host, 'session.list', { workspaceId: 'w1' }),
      ).map((one) => one.sessionId);

      expect(listed).toEqual([PARENT]);
    });
  });

  it('执行记录入口声明对了来处，回放出的是派生会话自己那次运行', async () => {
    await withHost(full, async (host) => {
      await plantFamily(host);

      const child = resultOf<{ replay: SessionReplay }>(
        await call(host, 'session.replay', {
          sessionId: CHILD,
          parentSessionId: PARENT,
          ownerPluginId: SUBAGENT_PLUGIN_ID,
        }),
      );
      const member = resultOf<{ replay: SessionReplay }>(
        await call(host, 'session.replay', {
          sessionId: MEMBER,
          parentSessionId: PARENT,
          ownerPluginId: TEAM_PLUGIN_ID,
        }),
      );

      expect([child, member].map(({ replay }) => replay.runs.map((run) => run.runId))).toEqual([
        ['r1-sub-sa-9'],
        ['r-member'],
      ]);
    });
  });

  it('还没留下日志的子代理给空回放，不是错误', async () => {
    await withHost(full, async (host) => {
      await plant(host, PARENT, okRun('r1', 100));

      const result = resultOf<{ replay: SessionReplay }>(
        await call(host, 'session.replay', {
          sessionId: childSessionIdOf(PARENT, 'never-started'),
          parentSessionId: PARENT,
          ownerPluginId: SUBAGENT_PLUGIN_ID,
        }),
      );

      expect({ events: result.replay.events, runs: result.replay.runs.length }).toEqual({
        events: 0,
        runs: 0,
      });
    });
  });

  it.each([
    ['团队插件来读子代理的执行记录', { sessionId: CHILD, ownerPluginId: TEAM_PLUGIN_ID }],
    ['子代理插件来读成员的执行记录', { sessionId: MEMBER, ownerPluginId: SUBAGENT_PLUGIN_ID }],
    [
      '父会话不是当前对话',
      { sessionId: CHILD, parentSessionId: 's2', ownerPluginId: SUBAGENT_PLUGIN_ID },
    ],
    [
      '不声明来处直接读',
      { sessionId: CHILD, parentSessionId: undefined, ownerPluginId: undefined },
    ],
  ])('%s：拒绝', async (_label, params) => {
    await withHost(full, async (host) => {
      await plantFamily(host);

      const sent = Object.fromEntries(
        Object.entries({ parentSessionId: PARENT, ...params }).filter(
          ([, value]) => value !== undefined,
        ),
      );

      expect(codeOf(await call(host, 'session.replay', sent))).toBe('DERIVED_SESSION_REJECTED');
    });
  });

  it('用量：子代理按作证精确归属，成员按调用方担保', async () => {
    await withHost(full, async (host) => {
      await plantFamily(host);

      const detail = resultOf<RunDetail>(
        await call(host, 'run.inspect', { sessionId: PARENT, runId: 'r1' }),
      );

      expect({
        total: detail.totalTokens?.inputTokens,
        children: detail.children
          .map((child) => [child.sessionId, child.localId ?? null, child.attribution])
          .sort(),
      }).toEqual({
        total: 127,
        children: [
          [CHILD, 'sa-9', 'attested'],
          [MEMBER, null, 'caller'],
        ].sort(),
      });
    });
  });
});

describe('真实目录下的派生会话：递归汇总', () => {
  /**
   * 子代理自己又派了一个、成员也派了一个：孙子辈挂在各自的父亲底下，不平铺成父会话的孩子——
   * 平铺会让它被汇总两次。成员那一支父日志里没有作证（按调用方担保），子代理那一支按作证精确归属。
   * （此前在 Host 的 observability 用例里，硬切 C5 后它依赖真实插件的记号登记，搬来这里。）
   */
  it('自己烧的与含派出去的分开给，孙子辈只算一次', async () => {
    await withHost(full, async (host) => {
      const child = childSessionIdOf(PARENT, 'a1');
      const grandchild = childSessionIdOf(child, 'a2');
      const member = memberSessionIdOf(PARENT, 'writer', 'k1');
      const memberChild = childSessionIdOf(member, 'a3');
      await plant(host, PARENT, [
        ...okRun('r1', 100).slice(0, 2),
        reportOf(PARENT, 'a1'),
        ...okRun('r1', 100).slice(2),
      ]);
      await plant(host, child, [
        ...okRun('r2', 200).slice(0, 2),
        reportOf(child, 'a2'),
        ...okRun('r2', 200).slice(2),
      ]);
      await plant(host, grandchild, okRun('r3', 400));
      await plant(host, member, okRun('r4', 800));
      await plant(host, memberChild, okRun('r5', 1_600));

      const detail = resultOf<RunDetail>(
        await call(host, 'run.inspect', { sessionId: PARENT, runId: 'r1' }),
      );

      expect({
        own: detail.ownTokens?.inputTokens,
        total: detail.totalTokens?.inputTokens,
        children: detail.children.map((one) => [one.sessionId, one.attribution]).sort(),
        grandchildren: detail.children
          .flatMap((one) => one.children.map((g) => g.sessionId))
          .sort(),
      }).toEqual({
        own: 100,
        total: 3_100,
        children: [
          [child, 'attested'],
          [member, 'caller'],
        ].sort(),
        grandchildren: [grandchild, memberChild].sort(),
      });
    });
  });
});

describe('目录里没有登记者时，同一批标识没有任何归属', () => {
  it('不回落按插件名或记号认领：执行记录拒读，用量不归', async () => {
    await withHost(withoutOwners, async (host) => {
      await plantFamily(host);

      const replayed = await call(host, 'session.replay', {
        sessionId: CHILD,
        parentSessionId: PARENT,
        ownerPluginId: SUBAGENT_PLUGIN_ID,
      });
      const detail = resultOf<RunDetail>(
        await call(host, 'run.inspect', { sessionId: PARENT, runId: 'r1' }),
      );
      const listed = resultOf<readonly HostSession[]>(
        await call(host, 'session.list', { workspaceId: 'w1' }),
      ).map((one) => one.sessionId);

      expect({
        replay: codeOf(replayed),
        children: detail.children.length,
        // 格式判据与归属无关：无人认领的派生日志同样不是用户开的对话。
        listed,
      }).toEqual({ replay: 'DERIVED_SESSION_REJECTED', children: 0, listed: [PARENT] });
    });
  });
});
