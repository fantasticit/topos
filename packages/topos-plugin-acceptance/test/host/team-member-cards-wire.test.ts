/**
 * **Wire**：成员卡与团队活动分区穿过真目录、真 Host、App 的转录投影与 CLI（design §23.21，硬切
 * C6-5/6/7）。
 *
 *  - Team 的真实成员卡出口（`withMemberCards`）发出的帧经线上解码进 App 转录：同 (owner, key) 后到者
 *    替换先到者，行上带着交给 Team `member-cards` 界面的实例与快照；CLI 按通用规则每帧一行、不打载荷；
 *  - 真 Host 的 `plugin.list` 把 Team 的 `member-cards`（transcript-card）与 `team-activity`
 *    （conversation-inspector）两个界面投影给 App；
 *  - 两个界面取数的 control（`team.cards.board` / `team.activity.read`）经真 Host 的 `plugin.call`
 *    调得到。
 */
import { describe, expect, it } from 'vitest';

import type { AgentEvent } from '@topos/core';
import { parseServerFrame, wireFrameOf, type ServerFrame } from '@topos/core/protocol';
import { applyFrame, emptyTranscript } from '@topos/app/transcript';
import {
  catalogInspectorSurfaces,
  catalogTranscriptCardSurfaces,
  pluginCatalogRowsOf,
} from '@topos/app/plugin-catalog';
import {
  MEMBER_CARDS_SURFACE,
  TEAM_ACTIVITY_SURFACE,
  memberFrameOf,
  memberReportEvent,
  memberStartedEvent,
  withMemberCards,
} from '@topos/plugin-team';

import { translateEvent } from '@cli/view/translate.js';

import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';
import { openWorkspace, withHost } from '@host-test/support.js';

import { startOfficialPluginRuntimeFixture } from '../fixtures/official-plugin-runtime.js';

const TEAM = '@topos/plugin-team';

function bridgeOf(host: ToposHost) {
  let id = 0;
  return async (method: string, params?: Record<string, unknown>): Promise<unknown> => {
    id += 1;
    const reply = await dispatchControl(host, { jsonrpc: '2.0', id, method, params });
    if (!('result' in reply)) {
      throw new Error(JSON.stringify(reply));
    }
    return reply.result;
  };
}

/** 真实出口发出的事件按宿主出口编码（`wireFrameOf`）、再按 App live-state 同一条路解码。 */
function framesOf(events: readonly AgentEvent[]): readonly ServerFrame[] {
  return events.map((event, index) => {
    const decoded = parseServerFrame(
      JSON.parse(
        JSON.stringify(
          wireFrameOf({ v: 2, runId: 'r1', seq: index + 1, ts: index + 1, kind: 'event', event }),
        ),
      ),
    );
    if (!decoded.ok) {
      throw new Error('成员卡帧没过线上解码');
    }
    return decoded.frame;
  });
}

function emitted(): readonly AgentEvent[] {
  const out: AgentEvent[] = [];
  const emit = withMemberCards((event) => out.push(event), 'wire-session', '质量小队');
  emit(
    memberFrameOf(
      memberStartedEvent({ member: '复核', workItemId: 'w1', expert: 'reviewer', task: '审改动' }),
    ),
  );
  emit(
    memberFrameOf(
      memberReportEvent({ member: '复核', workItemId: 'w1', status: 'completed', summary: '通过' }),
    ),
  );
  return out;
}

describe('成员卡穿 App 转录与 CLI', () => {
  it('同键后到者替换先到者：一张卡、带 Team 界面的实例与最新快照；CLI 每帧一行、不打载荷', () => {
    const events = emitted();
    const rows = framesOf(events).reduce(applyFrame, emptyTranscript()).rows;
    const cards = rows.filter((row) => row.viewInstance !== undefined);

    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({
      pluginOwner: TEAM,
      viewInstance: {
        surface: MEMBER_CARDS_SURFACE,
        payload: { member: '复核', status: 'completed', task: '通过', team: '质量小队' },
      },
    });

    const lines = events
      .map((event) => translateEvent(event))
      .filter((line) => line !== undefined && line !== null);
    expect(lines.length).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(lines)).not.toContain('"payload"');
  });
});

describe('成员卡与团队活动分区穿真 Host', () => {
  it('两个界面经 plugin.list 进 App 目录，两个取数 control 经 plugin.call 调得到', async () => {
    const plugins = await startOfficialPluginRuntimeFixture(new Set([TEAM, '@topos/plugin-work']));
    try {
      await withHost(
        async (host) => {
          await openWorkspace(host);
          const call = bridgeOf(host);
          const catalog = pluginCatalogRowsOf(await call('plugin.list'));
          expect(
            catalogTranscriptCardSurfaces(catalog).map((one) => [one.pluginId, one.id]),
          ).toContainEqual([TEAM, MEMBER_CARDS_SURFACE]);
          expect(
            catalogInspectorSurfaces(catalog).map((one) => [one.pluginId, one.id]),
          ).toContainEqual([TEAM, TEAM_ACTIVITY_SURFACE]);

          const board = (await call('plugin.call', {
            pluginId: TEAM,
            method: 'team.cards.board',
            params: { workspaceId: 'w1', sessionId: 's1', team: 'quality-team' },
          })) as Record<string, unknown>;
          expect(board).toMatchObject({ entries: [], owned: [] });

          const activity = (await call('plugin.call', {
            pluginId: TEAM,
            method: 'team.activity.read',
            params: { workspaceId: 'w1', sessionId: 's1' },
          })) as Record<string, unknown>;
          expect(activity).toEqual({ tree: [] });
        },
        { pluginCatalog: plugins.host.catalog, pluginContributions: plugins.host.registry },
      );
    } finally {
      await plugins.dispose();
    }
  });
});
