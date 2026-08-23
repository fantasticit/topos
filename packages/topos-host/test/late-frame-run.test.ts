/**
 * **迟到的帧属于它自己那一轮，不属于"此刻正在跑的那一轮"。**
 *
 * `emitFrame` 取的是**当前 journal** 的运行标识（`host.ts`），而帧头里本来就写着
 * 自己是哪一次运行的（`protocol/seq.ts` 的 `makeHead`）。两者在一种情况下必然不同：
 * 上一轮派出去的成员 / 作业比团长活得久，它们的帧在下一轮开始之后才发出来。
 *
 * 后果不是"多一帧"，是**新这一轮少一帧**：迟到的 seq 14 被记进新一轮的已发序号集，
 * 新这一轮真正的第 14 帧撞上它，`emitFrame` 直接 return——那一段内容在界面上
 * 凭空消失，而没有任何一处报错。
 */
import { describe, expect, it } from 'vitest';

import type { ToposHost } from '@/host.js';

import { openWorkspace, withHost } from './support.js';

interface FrameEnvelope {
  readonly type?: string;
  readonly frame?: { readonly runId?: string; readonly seq?: number };
}

/** 造一帧。**带运行标识**——真帧一律带，帧头是 `runId` 的唯一来源。 */
function frameAt(runId: string, seq: number): never {
  return { v: 1, runId, seq, ts: seq, kind: 'event', event: { type: 'run.started' } } as never;
}

function idOf(envelope: FrameEnvelope): string {
  return `${envelope.frame?.runId ?? '?'}#${String(envelope.frame?.seq)}`;
}

async function collect(
  sessionId: string,
  emit: (host: ToposHost) => void,
): Promise<readonly string[]> {
  return withHost(async (host) => {
    await openWorkspace(host);
    await host.createSession(sessionId, 'w1');
    const seen: FrameEnvelope[] = [];
    const listener = (envelope: FrameEnvelope): void => {
      if (envelope.type === 'frame') {
        seen.push(envelope);
      }
    };
    const stop = host.onEnvelope(listener as never);
    host.attach(listener as never, sessionId, 0);
    emit(host);
    stop();
    return seen.map(idOf);
  });
}

describe('上一轮的迟到帧', () => {
  it('不占用新一轮的序号——新一轮的第 14 帧照样送得到', async () => {
    const sent = await collect('s1', (host) => {
      host.journalOf('s1', 'r1');
      host.emitFrame('s1', frameAt('r1', 13));
      host.dropJournal('s1');
      // 用户发了第二句：新 journal，序号从 1 起。
      host.journalOf('s1', 'r2');
      host.emitFrame('s1', frameAt('r2', 1));
      // 上一轮派出去的成员这时才收场，带的是 r1 的标识。
      host.emitFrame('s1', frameAt('r1', 14));
      // 新这一轮自己的第 14 帧。
      host.emitFrame('s1', frameAt('r2', 14));
    });

    expect(sent).toEqual(['r1#13', 'r2#1', 'r1#14', 'r2#14']);
  });

  it('同一次运行内重复的序号仍然挡住——断线续传会重发', async () => {
    const sent = await collect('s2', (host) => {
      host.journalOf('s2', 'r1');
      host.emitFrame('s2', frameAt('r1', 1));
      host.emitFrame('s2', frameAt('r1', 1));
    });

    expect(sent).toEqual(['r1#1']);
  });

  it('上一轮的迟到帧自己也去重——它续传时同样会被重发', async () => {
    const sent = await collect('s3', (host) => {
      host.journalOf('s3', 'r1');
      host.emitFrame('s3', frameAt('r1', 9));
      host.dropJournal('s3');
      host.journalOf('s3', 'r2');
      host.emitFrame('s3', frameAt('r2', 1));
      host.emitFrame('s3', frameAt('r1', 9));
    });

    expect(sent).toEqual(['r1#9', 'r2#1']);
  });
});
