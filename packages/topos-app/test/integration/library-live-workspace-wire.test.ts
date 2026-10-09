/**
 * **Wire 未完成不算完成。**
 *
 * `library-live.ts` 那条用例证明得了"给了工作区就写进去"，证明不了折帧那一处真的把
 * 工作区交了上去。中间断掉的现象与这次要修的 bug 一模一样——刚产出的文件落进
 * 「未关联工作区」，而屏幕上没有任何一处说得出为什么。
 */
import { describe, expect, it } from 'vitest';

import { applyEnvelope, emptyLive, upsertSession } from '@/app/composition/live-state.js';
import type { UiSession } from '@/features/conversation/model/session.js';
import { libraryOwnerPublishedWireEvent } from '@/../test/fixtures/file-frames';

const SESSION: UiSession = {
  sessionId: 's1',
  workspaceId: 'w1',
  phase: 'idle',
  pendingRequests: [],
} as never;

function publishEnvelope() {
  return {
    type: 'frame',
    sessionId: 's1',
    frame: {
      v: 2,
      runId: 'r1',
      seq: 1,
      ts: 1,
      kind: 'event',
      event: libraryOwnerPublishedWireEvent({
        id: 'a1',
        name: '报告.md',
        kind: 'document',
        bytes: 12,
        createdAt: 1,
        mediaType: 'text/markdown',
        digest: 'sha256:abc',
        origin: { runId: 'r1' },
      }),
    },
  } as never;
}

describe('刚发布的产物归到发布它的会话所属工作区', () => {
  it('折一帧之后，资料库里那一行带着工作区', () => {
    const state = upsertSession(emptyLive(), SESSION);

    const next = applyEnvelope(state, publishEnvelope());

    expect(next.library.find((row) => row.id === 'a1')).toMatchObject({
      sessionId: 's1',
      workspaceId: 'w1',
    });
  });

  /*
   * 认不出那条会话时**不写这个键**：写一个猜出来的工作区，会把文件安静地归到别人名下
   * ——那比明确的「未关联工作区」更坏，因为它看不出来。
   */
  it('认不出会话时不猜一个工作区', () => {
    const next = applyEnvelope(emptyLive(), publishEnvelope());

    expect(Object.hasOwn(next.library.find((row) => row.id === 'a1') ?? {}, 'workspaceId')).toBe(
      false,
    );
  });
});
