/**
 * **agent 报错，界面必须说出来。**
 *
 * 实测：一条 `error` 事件在界面上**完全不留痕迹**，三处各自独立地把它弄没了：
 *
 *  1. `applyEvent` 的兜底分支只造一个空行——`error.message` 在第一步就被扔了；
 *  2. `rowHasSurface` 要求正文非空，那个空行随即被滤掉；
 *  3. 就算它活下来，`PROCESS_KINDS` 里没有 `notice`，`AssistantBodyRow` 返回 `null`。
 *
 * 三层里修任何一层都不够。用户看到的是：agent 停了，屏幕上什么都没有——
 * 他分不清是跑完了、卡住了，还是炸了。
 *
 * `notice` 同理：模型请求降级、用量补零、未知终止原因，都走这条路，也都一样消失。
 * 那些恰恰是"这次结果为什么和预期不一样"的唯一线索。
 */
import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { TranscriptPane } from '@/AppTranscript.js';
import { applyFrame, emptyTranscript, type TranscriptState } from '@/transcript-model.js';
import type { ServerFrame } from '@topos/core/protocol';

afterEach(cleanup);

function event(seq: number, body: Record<string, unknown>): ServerFrame {
  return { v: 1, runId: 'r1', seq, ts: seq, kind: 'event', event: body } as never;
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

describe('错误进得了转录', () => {
  it('错误正文落进行里，不在投影这一步蒸发', () => {
    const state = feed([
      event(1, {
        type: 'error',
        error: { code: 'topos.host.run-failed', message: '端点连不上', retryable: true },
      }),
    ]);

    const row = state.rows.find((one) => one.kind === 'notice');
    expect(row?.text).toContain('端点连不上');
  });

  it('错误码也要留着——排障时它比文案有用', () => {
    const state = feed([
      event(1, { type: 'error', error: { code: 'MODEL_CALL_FAILED', message: '炸了' } }),
    ]);

    expect(state.rows.find((one) => one.kind === 'notice')?.name).toBe('MODEL_CALL_FAILED');
  });

  it('画得出来——不是一个被 null 掉的行', () => {
    const transcript = feed([
      event(1, { type: 'message.delta', channel: 'answer', text: '我试试' }),
      event(2, { type: 'error', error: { code: 'MODEL_CALL_FAILED', message: '端点连不上' } }),
    ]);

    const { container } = render(<TranscriptPane transcript={transcript} session={SESSION} />);

    expect(container.querySelector('[data-row="notice"]')).not.toBeNull();
    expect(container.textContent).toContain('端点连不上');
  });

  it('notice 同样看得见——降级这类是"结果为什么不一样"的唯一线索', () => {
    const transcript = feed([
      // 换一个码：`MODEL_USAGE_FILLED` 现在刻意不进屏幕（见 notice-muted.test.ts），
      // 而这一条要测的是提示看不看得见，不是那个码。
      event(1, {
        type: 'notice',
        level: 'warn',
        code: 'MODEL_DEGRADED',
        message: '降级到备用端点',
      }),
    ]);

    const { container } = render(<TranscriptPane transcript={transcript} session={SESSION} />);

    // 判据落在**行与码**上，不落在正文（那是文案，本仓库禁止断言它）。
    const row = container.querySelector('[data-row="notice"]');
    expect(row).not.toBeNull();
    expect(row?.getAttribute('data-notice-code')).toBe('MODEL_DEGRADED');
  });

  /**
   * `run.started` / `run.finished` 这类**没有正文**的事件仍然不该占屏幕：
   * 它们的信息已经由相位与转录本身表达了，画出来只是噪音。
   */
  it('没有正文的已知事件照旧不占屏幕', () => {
    const transcript = feed([
      event(1, { type: 'run.started', runId: 'r1', sessionId: 's' }),
      event(2, { type: 'run.finished', status: 'ok' }),
    ]);

    const { container } = render(<TranscriptPane transcript={transcript} session={SESSION} />);

    expect(container.querySelector('[data-row="notice"]')).toBeNull();
  });
});

/**
 * **没东西可展开的卡片，不该摆一个展开箭头。**
 *
 * 截图里那张「任务列表 ⌄」点开是空的：`work_create` 这类工具不发 `tool.progress`，
 * 而 `tool.finished` 按协议**不带输出**（结果落在会话日志的 `tool.result` 里，
 * 不上帧流）。于是卡片有头无身——用户点开一次，什么都没有，再点一次，还是没有。
 */
describe('空卡片不摆展开箭头', () => {
  it('工具没有任何输出时，不给展开入口', async () => {
    const user = userEvent.setup();
    const transcript = feed([
      event(1, { type: 'tool.started', callId: 'c1', name: 'work_create' }),
      event(2, { type: 'tool.finished', callId: 'c1', name: 'work_create', status: 'ok' }),
    ]);

    const { container } = render(<TranscriptPane transcript={transcript} session={SESSION} />);

    await user.click(container.querySelector('[data-activity-toggle]') as HTMLElement);
    const card = container.querySelector('[data-row="tool"]');
    expect(card).not.toBeNull();
    expect(card?.querySelector('[data-process-toggle]')).toBeNull();
  });

  it('有输出的照常可以展开', () => {
    const transcript = feed([
      event(1, { type: 'tool.started', callId: 'c1', name: 'Bash' }),
      event(2, { type: 'tool.progress', callId: 'c1', name: 'Bash', text: '跑完了' }),
    ]);

    const { container } = render(<TranscriptPane transcript={transcript} session={SESSION} />);

    expect(
      container.querySelector('[data-row="tool"]')?.querySelector('[data-process-toggle]'),
    ).not.toBeNull();
  });
});
