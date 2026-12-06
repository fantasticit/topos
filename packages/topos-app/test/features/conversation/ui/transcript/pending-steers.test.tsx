/**
 * **插话（U08）等待并入时在哪儿**：只画在转录末尾、不进排队条；并入前可撤下（沿用队列项那一个动作），
 * 排队条改序时插话那几项原样接在后面。断言落在条目归属与交出去的身份上，不断言文案与颜色。
 */
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { PendingSteers } from '@/features/conversation/ui/transcript/PendingSteers.js';
import { ComposerQueue } from '@/features/conversation/ui/queue/ComposerQueue.js';
import type { QueuedItem } from '@/platform/host/contracts/queued-item.js';

afterEach(cleanup);

const ITEMS: readonly QueuedItem[] = [
  { id: 'a', text: '排着的甲', at: 1 },
  { id: 's', text: '只改 docs', at: 2, delivery: 'steer' },
  { id: 'c', text: '排着的丙', at: 3 },
];

function queueProps(items: readonly QueuedItem[]) {
  return {
    items,
    onPromote: vi.fn(),
    onRemove: vi.fn(),
    onRecall: vi.fn(),
    onReorder: vi.fn(),
  };
}

it('转录末尾只画插话那几项，撤下交出它的身份；没有插话整块不渲染', () => {
  const onRemove = vi.fn();
  const view = render(<PendingSteers items={ITEMS} onRemove={onRemove} />);
  const pending = view.container.querySelectorAll('[data-pending-steer]');
  expect([...pending].map((one) => one.getAttribute('data-pending-steer'))).toEqual(['s']);
  fireEvent.click(view.container.querySelector('[data-pending-steer-action="remove"]')!);
  expect(onRemove).toHaveBeenCalledWith('s');
  cleanup();

  const empty = render(<PendingSteers items={ITEMS.filter((one) => one.delivery !== 'steer')} />);
  expect(empty.container.querySelector('[data-pending-steers]')).toBeNull();
});

it('排队条不列插话；改序交全量身份，插话那几项接在后面', () => {
  const props = queueProps(ITEMS);
  const view = render(<ComposerQueue {...props} />);
  const rows = view.container.querySelectorAll('[data-queue-item]');
  expect(rows).toHaveLength(2);
  fireEvent.keyDown(rows[0]!, { key: 'ArrowDown', altKey: true });
  expect(props.onReorder).toHaveBeenCalledWith(['c', 'a', 's']);
  cleanup();

  const onlySteer = render(<ComposerQueue {...queueProps([ITEMS[1]!])} />);
  expect(onlySteer.container.querySelector('[data-queue-bar]')).toBeNull();
});
