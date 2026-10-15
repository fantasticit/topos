/**
 * **提示不许把对话盖掉。**
 *
 * 一次网络抖动会连发好几条 `MODEL_RETRY`（第 1 次、第 2 次、第 3 次……），
 * 而上一版把每一条都画成一个大黄块——实测截图里两条就占满了整屏，正文被挤没了。
 * 提示的用处是"顺带告诉你发生了什么"，一旦它比正文还大，就成了另一种噪音。
 *
 * 两条纪律：
 *
 *  1. **连着的同码提示合并成一条**，带上次数。重试的信息量是"它在重试、试了几次"，
 *     不是"这里有三段几乎一样的话"；
 *  2. **提示是一行，不是一块**。真正的失败（`error`）才配一个显眼的框——
 *     两者都做成大块，用户就学会了一起无视。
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

const SESSION = {
  sessionId: 's',
  workspaceId: 'w',
  phase: 'idle',
  pendingRequests: [],
} as never;

function retry(seq: number, attempt: number): ServerFrame {
  return event(seq, {
    type: 'notice',
    level: 'warn',
    code: 'MODEL_RETRY',
    message: `模型调用失败（类别 network，错误码 ECONNRESET），第 ${String(attempt)} 次尝试后等待重试。`,
  });
}

describe('连着的同码提示合并', () => {
  it('三次重试只占一行，并说清是三次', () => {
    const transcript = feed([retry(1, 1), retry(2, 2), retry(3, 3)]);

    const { container } = render(<TranscriptPane transcript={transcript} session={SESSION} />);

    const notices = container.querySelectorAll('[data-row="notice"]');
    expect(notices).toHaveLength(1);
    expect(notices[0]?.getAttribute('data-notice-count')).toBe('3');
  });

  it('合并之后留的是**最后一条**——用户要知道它现在到哪一步了', () => {
    const transcript = feed([retry(1, 1), retry(2, 2), retry(3, 3)]);

    const { container } = render(<TranscriptPane transcript={transcript} session={SESSION} />);

    expect(container.textContent).toContain('第 3 次');
    expect(container.textContent).not.toContain('第 1 次');
  });

  it('不同码的不合并——那是两件事', () => {
    const transcript = feed([
      retry(1, 1),
      // 换一个码：`MODEL_USAGE_FILLED` 现在刻意不进屏幕（见 notice-muted.test.ts）。
      event(2, { type: 'notice', level: 'warn', code: 'MODEL_DEGRADED', message: '降级' }),
    ]);

    const { container } = render(<TranscriptPane transcript={transcript} session={SESSION} />);

    expect(container.querySelectorAll('[data-row="notice"]')).toHaveLength(2);
  });

  /**
   * **两条同码的报错不是同一件事。**
   *
   * 只按 code 合并会把它们并成一条、只留最后那条，第一条的正文彻底消失——
   * 屏幕上没有任何痕迹说它发生过。而重试那种刷屏之所以该合并，是因为它们
   * 只差一个次数。所以 `error` 级要一字不差才合并。
   */
  it('同码但正文不同的两条报错各占一条，谁都不许被吃掉', () => {
    const transcript = feed([
      event(1, { type: 'error', error: { code: 'TOOL_FAILED', message: '读文件失败：权限不足' } }),
      event(2, { type: 'error', error: { code: 'TOOL_FAILED', message: '写文件失败：磁盘已满' } }),
    ]);

    const { container } = render(<TranscriptPane transcript={transcript} session={SESSION} />);

    expect(container.querySelectorAll('[data-row="notice"]')).toHaveLength(2);
    expect(container.textContent).toContain('权限不足');
    expect(container.textContent).toContain('磁盘已满');
  });

  it('一字不差的两条报错仍然合并——上一条不是把合并整个关掉了', () => {
    const transcript = feed([
      event(1, { type: 'error', error: { code: 'TOOL_FAILED', message: '读文件失败：权限不足' } }),
      event(2, { type: 'error', error: { code: 'TOOL_FAILED', message: '读文件失败：权限不足' } }),
    ]);

    const { container } = render(<TranscriptPane transcript={transcript} session={SESSION} />);

    const notices = container.querySelectorAll('[data-row="notice"]');
    expect(notices).toHaveLength(1);
    expect(notices[0]?.getAttribute('data-notice-count')).toBe('2');
  });

  it('中间隔了正文就不合并——它们分属两段对话', () => {
    const transcript = feed([
      retry(1, 1),
      event(2, { type: 'message.delta', channel: 'answer', text: '继续' }),
      retry(3, 2),
    ]);

    const { container } = render(<TranscriptPane transcript={transcript} session={SESSION} />);

    expect(container.querySelectorAll('[data-row="notice"]')).toHaveLength(2);
  });
});

describe('提示与失败的分量不一样', () => {
  it('提示是一行，不摆成一个大块', () => {
    const transcript = feed([retry(1, 1)]);

    const { container } = render(<TranscriptPane transcript={transcript} session={SESSION} />);

    // 判据是**我们自己声明的形状**，不是 antd 的类名——后者改一次名，
    // 这条就会在行为一个字没变的情况下变红。
    expect(container.querySelector('[data-row="notice"]')?.getAttribute('data-notice-shape')).toBe(
      'line',
    );
  });

  it('真正的失败仍然显眼——它值得占一块', () => {
    const transcript = feed([
      event(1, { type: 'error', error: { code: 'MODEL_CALL_FAILED', message: '端点连不上' } }),
    ]);

    const { container } = render(<TranscriptPane transcript={transcript} session={SESSION} />);

    expect(container.querySelector('[data-row="notice"]')?.getAttribute('data-notice-shape')).toBe(
      'block',
    );
  });
});
