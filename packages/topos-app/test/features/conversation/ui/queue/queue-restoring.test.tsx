/**
 * 宿主重启后的恢复空窗（S-APP-14）：归属插件本代还没发布过队列快照时，排队条位置画一行「正在
 * 恢复」占位而不是消失；首个快照一到原位替换成队列（空队列即撤下）。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { applyQueueEnvelope } from '@/features/conversation/model/queue/session-queue.js';
import { ComposerQueue } from '@/features/conversation/ui/queue/ComposerQueue.js';
import { queueEnvelopeOf } from '@/platform/host/contracts/queued-item.js';

afterEach(cleanup);

const handlers = {
  onPromote: () => undefined,
  onRemove: () => undefined,
  onRecall: () => undefined,
  onReorder: () => undefined,
};

describe('恢复空窗', () => {
  it('信封带 restoring 才记下；下一份快照不带即清掉，只动那一条会话', () => {
    const restoring = queueEnvelopeOf({ sessionId: 's1', items: [], restoring: true });
    expect(restoring?.restoring).toBe(true);
    expect(queueEnvelopeOf({ sessionId: 's1', items: [], restoring: 'yes' })?.restoring).toBe(
      undefined,
    );
    const state = { queues: {}, queueRestoring: { s2: true as const } };
    const during = applyQueueEnvelope(state, 's1', [], true);
    expect(during.queueRestoring).toEqual({ s1: true, s2: true });
    const after = applyQueueEnvelope(during, 's1', [{ id: 'q', text: '下一句', at: 1 }]);
    expect(after.queueRestoring).toEqual({ s2: true });
    expect(after.queues).toEqual({ s1: [{ id: 'q', text: '下一句', at: 1 }] });
  });

  it('空窗里画占位行（不是空态、不消失）；快照到达后原位换成队列', () => {
    const view = render(<ComposerQueue items={[]} restoring {...handlers} />);
    expect(document.querySelector('[data-queue-restoring="true"]')?.getAttribute('role')).toBe(
      'status',
    );
    view.rerender(<ComposerQueue items={[{ id: 'q', text: '下一句', at: 1 }]} {...handlers} />);
    expect(document.querySelector('[data-queue-restoring]')).toBeNull();
    expect(document.querySelectorAll('[data-queue-bar] li')).toHaveLength(1);
    view.rerender(<ComposerQueue items={[]} {...handlers} />);
    expect(document.querySelector('[data-queue-bar]')).toBeNull();
  });
});
