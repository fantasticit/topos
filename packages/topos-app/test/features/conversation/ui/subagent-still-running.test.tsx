/**
 * **子代理还在跑的时候，别说「已完成」。**
 *
 * 子代理是后台起的：父代理那次运行早早收尾，而它还在干活。相位说的是**那次运行**
 * 的事，它落 `idle` 是对的——`submit` 的门闩挂在相位上，压住它会让会话此后收到的
 * 每一句话都石沉大海（`topos-host` 的 `session-not-stranded.test.ts` 钉着这条）。
 *
 * 所以「还有没有活儿在跑」这件事由**界面自己从行里看**：`subagent.started` 之后
 * 没有报告，那张卡片就还在转。判据是行，不是相位——两者本来就是两件事。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { type TranscriptState } from '@/features/conversation/model/transcript/transcript-types.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';
import type { ServerFrame } from '@topos/core/protocol';

afterEach(cleanup);

function event(seq: number, body: Record<string, unknown>): ServerFrame {
  return { v: 2, runId: 'r1', seq, ts: seq, kind: 'event', event: body } as never;
}

function feed(frames: readonly ServerFrame[]): TranscriptState {
  return frames.reduce(applyFrame, emptyTranscript());
}

const IDLE = { sessionId: 's', workspaceId: 'w', phase: 'idle', pendingRequests: [] } as never;

/**
 * 这一轮的状态。**读的是闭集里那个值，不是屏幕上那句话**——文案断言在本仓是机检拦下的
 * （`topos/no-presentation-assertion`），而且它把用例绑在措辞上：改一个字就红，而红的
 * 那一条什么毛病都没查出来。
 */
function statusOf(root: ParentNode): string | null {
  return (
    root.querySelector('article[data-role="assistant"]')?.getAttribute('data-turn-state') ?? null
  );
}

describe('子代理在跑时的那句话', () => {
  it('派出了还没回音——不许说已完成', () => {
    const transcript = feed([
      event(1, { type: 'message.delta', channel: 'answer', text: '我先派个人' }),
      event(2, { type: 'subagent.started', id: 'sa1', expert: 'researcher', task: '去查' }),
    ]);

    const { container } = render(<TranscriptPane transcript={transcript} session={IDLE} />);

    expect(statusOf(container)).not.toBe('settled');
  });

  it('报告回来了就照常收口', () => {
    const transcript = feed([
      event(1, { type: 'message.delta', channel: 'answer', text: '我先派个人' }),
      event(2, { type: 'subagent.started', id: 'sa1', expert: 'researcher', task: '去查' }),
      event(3, { type: 'subagent.report', id: 'sa1', status: 'completed', summary: '查到了' }),
    ]);

    const { container } = render(<TranscriptPane transcript={transcript} session={IDLE} />);

    expect(statusOf(container)).toBe('settled');
  });

  it('压根没派过子代理的会话不受影响', () => {
    const transcript = feed([
      event(1, { type: 'message.delta', channel: 'answer', text: '直接答了' }),
    ]);

    const { container } = render(<TranscriptPane transcript={transcript} session={IDLE} />);

    expect(statusOf(container)).toBe('settled');
  });

  it('两个子代理只回来一个，仍然不算完', () => {
    const transcript = feed([
      event(1, { type: 'subagent.started', id: 'sa1', expert: 'researcher', task: '甲' }),
      event(2, { type: 'subagent.started', id: 'sa2', expert: 'reviewer', task: '乙' }),
      event(3, { type: 'subagent.report', id: 'sa1', status: 'completed', summary: '甲好了' }),
    ]);

    const { container } = render(<TranscriptPane transcript={transcript} session={IDLE} />);

    expect(statusOf(container)).not.toBe('settled');
  });
});
