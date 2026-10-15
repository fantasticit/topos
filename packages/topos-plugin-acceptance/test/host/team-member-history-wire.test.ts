/**
 * **成员收尾时封存的历史卡**穿真 Host、核心回放与 App 转录投影（C8-6，照子代理历史卡的先例）。
 *
 * 实时阶段一位成员只有一张实时卡实例（不进日志）；收尾时 Team 往团长会话日志封存一张同键的描述符卡，
 * 正文带执行导轨（`steps` 块）。判据：
 *  - 运行中刷新：只有实时卡一张；
 *  - 收尾后刷新（宿主内存帧 + 历史回放）与重开会话（只有回放）：都只有一张，带着导轨；
 *  - Team 撤销之后回放：照样还原（只读封存的字节，不问在线插件）。
 */
import { describe, expect, it } from 'vitest';

import { openSessionLog, type AgentEvent, type WorkspaceContext } from '@topos/core';
import { parseServerFrame, wireFrameOf, type ServerFrame } from '@topos/core/protocol';
import { applyFrame, emptyTranscript } from '@topos/app/transcript';
import {
  memberActivityFrameOf,
  memberFrameOf,
  memberHistoryEventOf,
  memberReportEvent,
  memberStartedEvent,
  withMemberCards,
} from '@topos/plugin-team';

import { replayHistoryInto } from '@/history-replay.js';
import { openWorkspace, withHost } from '@host-test/support.js';

import { startOfficialPluginRuntimeFixture } from '../fixtures/official-plugin-runtime.js';

const TEAM = '@topos/plugin-team';
const SESSION = 'leader';

function liveFramesOf(events: readonly AgentEvent[]): ServerFrame[] {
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

async function replayedFrames(workspace: WorkspaceContext): Promise<ServerFrame[]> {
  const frames: ServerFrame[] = [];
  await replayHistoryInto({
    workspace,
    sessionId: SESSION,
    emit: (envelope) => {
      if (envelope.type === 'frames') {
        frames.push(...(envelope.frames as ServerFrame[]));
      }
      return true;
    },
  });
  return frames;
}

function memberCards(frames: readonly ServerFrame[]) {
  return frames
    .reduce(applyFrame, emptyTranscript())
    .rows.filter((row) => row.kind === 'view' && row.pluginOwner === TEAM);
}

/** 真实出口跑一位成员：起手、两段过程、收尾；收尾时经 `seal` 封存进真会话日志。 */
async function runMember(workspace: WorkspaceContext, finish: boolean): Promise<AgentEvent[]> {
  const out: AgentEvent[] = [];
  const log = openSessionLog({ store: workspace.events, sessionId: SESSION });
  const appended: Promise<unknown>[] = [];
  const emit = withMemberCards(
    (event) => out.push(event),
    SESSION,
    '质量小队',
    (card) => {
      appended.push(log.append([memberHistoryEventOf(card)]));
    },
  );
  emit(
    memberFrameOf(
      memberStartedEvent({
        member: '复核',
        workItemId: 'wi-1',
        expert: 'reviewer',
        task: '审改动',
        execution: { kind: 'local-cli', provider: 'codex' },
      }),
    ),
  );
  emit(
    memberActivityFrameOf({
      member: '复核',
      workItemId: 'wi-1',
      entry: { kind: 'text', id: 'm1', text: '先读改动面。', replace: true, done: true },
    }),
  );
  emit(
    memberActivityFrameOf({
      member: '复核',
      workItemId: 'wi-1',
      entry: {
        kind: 'tool',
        id: 't1',
        frame: {
          type: 'tool.started',
          callId: 't1',
          name: 'Bash',
          kind: 'exec',
          input: { command: 'git diff' },
        },
      },
    }),
  );
  if (finish) {
    emit(
      memberFrameOf(
        memberReportEvent({
          member: '复核',
          workItemId: 'wi-1',
          status: 'completed',
          summary: '通过',
        }),
      ),
    );
  }
  await Promise.resolve();
  await Promise.all(appended);
  return out;
}

describe('成员收尾时封存的历史卡', () => {
  it('运行中刷新只有一张；收尾后刷新与重开会话各只有一张、带导轨；Team 撤销后回放照样还原', async () => {
    const plugins = await startOfficialPluginRuntimeFixture(new Set([TEAM, '@topos/plugin-work']));
    let disposed = false;
    try {
      await withHost(
        async (host) => {
          await openWorkspace(host);
          await host.createSession(SESSION, 'w1');
          const workspace = await host.workspaceOf('w1');

          // 运行中：日志里还没有历史卡，刷新 = 内存帧 + 回放，只有实时卡那一张。
          const running = await runMember(workspace, false);
          const midway = memberCards([
            ...(await replayedFrames(workspace)),
            ...liveFramesOf(running),
          ]);
          expect(midway).toHaveLength(1);
          expect(midway[0]?.viewInstance).toBeDefined();

          // 收尾：封存一张同键的历史卡。
          const live = await runMember(workspace, true);
          const replay = await replayedFrames(workspace);

          // 重开会话：只有回放——一张描述符卡，带导轨（段落 + 工具帧）与结论。
          const reopened = memberCards(replay);
          expect(reopened).toHaveLength(1);
          expect(reopened[0]?.viewInstance).toBeUndefined();
          const steps = reopened[0]?.view?.blocks.find((block) => block.kind === 'steps');
          expect(steps).toMatchObject({
            kind: 'steps',
            steps: [
              { kind: 'text', text: '先读改动面。' },
              {
                kind: 'tool',
                id: 't1',
                frames: [expect.objectContaining({ type: 'tool.started' })],
              },
            ],
          });

          // 收尾后刷新：内存里的实时帧与回放的历史卡同键，只剩一张。
          expect(memberCards([...replay, ...liveFramesOf(live)])).toHaveLength(1);

          // Team 撤销之后：回放只读封存的字节，照样还原同一张。
          await plugins.dispose();
          disposed = true;
          const afterRevoke = memberCards(await replayedFrames(workspace));
          expect(afterRevoke).toHaveLength(1);
          expect(afterRevoke[0]?.view?.blocks.some((block) => block.kind === 'steps')).toBe(true);
        },
        { pluginCatalog: plugins.host.catalog, pluginContributions: plugins.host.registry },
      );
    } finally {
      if (!disposed) {
        await plugins.dispose();
      }
    }
  }, 120000);
});
