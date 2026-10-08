/**
 * **转录按发生的先后渲染，请求卡片不例外。**
 *
 * `assistantSurface` 此前分两趟走：先把非 request 的行铺完，再把"没挂上工具行的"
 * 请求**一律追加到最后**。于是一次提问出现在第 5 帧、模型第 6 帧接着说话，屏幕上
 * 却是那句话在上、提问框在下——而且用户答完之后它仍然钉在末尾，后面所有新消息都
 * 被推到它上方。用户看到的是"这个表单卡住不走了"。
 *
 * 挂在工具行下面的那些是**例外，且理由与本条不冲突**：它们记的是"这件事挂在这次
 * 调用上"，位置仍然是那次调用所在的位置。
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

function ask(seq: number, id: string): ServerFrame {
  return {
    v: 2,
    runId: 'r1',
    seq,
    ts: seq,
    kind: 'request',
    id,
    request: { type: 'input', prompt: '问你个事' },
  } as never;
}

/**
 * 审批**带得动 `callId`**，提问带不动——协议里 `InputRequest` 根本没有这个字段
 * （`protocol/requests.ts`）。因此"挂在工具行上"这条只对审批成立，而一次
 * `ask_user` 的提问按设计就是转录里独立的一行，位置只能由它到达的先后决定。
 */
function approval(seq: number, id: string, callId: string): ServerFrame {
  return {
    v: 2,
    runId: 'r1',
    seq,
    ts: seq,
    kind: 'request',
    id,
    request: {
      type: 'permission',
      callId,
      toolName: 'Bash',
      violation: { kind: 'path.outside', path: '/x', workspaceRoot: '/w', access: 'write' },
    },
  } as never;
}

function feed(frames: readonly ServerFrame[]): TranscriptState {
  return frames.reduce(applyFrame, emptyTranscript());
}

/** 屏幕上从上到下依次是什么。**判据是顺序，不是"渲染出来了没有"**。 */
function order(root: ParentNode): readonly string[] {
  return [...root.querySelectorAll('[data-row],[data-request],[data-task-list]')].map((node) => {
    const request = node.getAttribute('data-request');
    if (request !== null) {
      return `request:${request}`;
    }
    const tasks = node.getAttribute('data-task-list');
    return tasks === null ? String(node.getAttribute('data-row')) : 'tasks';
  });
}

describe('请求卡片按时序落位', () => {
  it('提问出现在它那一刻，后来的话在它下面', () => {
    const transcript = feed([
      event(1, { type: 'message.delta', channel: 'answer', text: '先说一句' }),
      event(2, { type: 'message.end', channel: 'answer' }),
      ask(3, 'q1'),
      event(4, { type: 'message.delta', channel: 'answer', text: '后来的话' }),
    ]);

    const { container } = render(<TranscriptPane transcript={transcript} session={undefined} />);

    expect(order(container)).toEqual(['text', 'request:q1', 'text']);
  });

  it('答完之后照样待在原处——不许飘到末尾去', () => {
    const transcript = feed([
      ask(1, 'q1'),
      event(2, { type: 'message.delta', channel: 'answer', text: '谢谢，继续' }),
    ]);

    const { container } = render(
      <TranscriptPane
        transcript={transcript}
        session={
          {
            sessionId: 's',
            workspaceId: 'w',
            phase: 'idle',
            pendingRequests: [],
            requestOutcomes: { q1: { outcome: 'answered', value: '东' } },
          } as never
        }
      />,
    );

    expect(order(container)).toEqual(['request:q1', 'text']);
  });

  it('审批按事件顺序独立展示并保留工具关联', () => {
    const transcript = feed([
      event(1, { type: 'tool.started', callId: 'c1', name: 'Bash' }),
      event(2, { type: 'tool.progress', callId: 'c1', name: 'Bash', text: '正在跑' }),
      approval(3, 'p1', 'c1'),
      event(4, { type: 'message.delta', channel: 'answer', text: '后来的话' }),
    ]);

    const { container } = render(<TranscriptPane transcript={transcript} session={undefined} />);

    // 审批与工具同行对齐，关联通过 data-request-for 保留。
    const tool = container.querySelector('[data-row="tool"]');
    expect(tool?.querySelector('[data-request="p1"]')).toBeNull();
    expect(container.querySelector('[data-request="p1"]')?.getAttribute('data-request-for')).toBe(
      'c1',
    );
    expect(order(container)).toEqual(['tool', 'request:p1', 'text']);
  });

  /**
   * 工具行**还没有任何输出**时，审批照样挂得上去。
   *
   * 这条以前不成立：`surfaceRows` 要求正文非空，而一个刚 `tool.started`、
   * 还没吐字的工具行会被整行滤掉——审批于是找不到宿主，掉回末尾。而"命令刚起、
   * 立刻撞上边界要审批"恰恰是最常见的时序：那一刻工具**必然**还没有输出。
   *
   * 工具行现在只要存在就可见（标题本身就是内容），这条随之成立。
   */
  it('工具行还没有输出时，审批仍然挂在那次调用上', () => {
    const transcript = feed([
      event(1, { type: 'tool.started', callId: 'c1', name: 'Bash' }),
      approval(2, 'p1', 'c1'),
      event(3, { type: 'message.delta', channel: 'answer', text: '后来的话' }),
    ]);

    const { container } = render(<TranscriptPane transcript={transcript} session={undefined} />);

    expect(container.querySelector('[data-request="p1"]')).not.toBeNull();
    expect(order(container)).toEqual(['tool', 'request:p1', 'text']);
  });
});
