import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { WorkflowGrid } from '@/ui/WorkflowGrid.js';
afterEach(cleanup);
it('空目录无伪造可操作条目', () => {
  const view = render(<WorkflowGrid items={[]} />);
  expect(view.container.querySelector('[data-asset-id]')).toBeNull();
});
it('流程按传入顺序显示且点击与键盘使用原始id', () => {
  const open = vi.fn();
  const view = render(
    <WorkflowGrid items={[{ name: 'a', description: 'desc' }, { name: 'b' }]} onOpen={open} />,
  );
  const cards = view.container.querySelectorAll('[data-asset-id]');
  expect([...cards].map((item) => item.getAttribute('data-asset-id'))).toEqual(['a', 'b']);
  fireEvent.click(cards[0]!);
  fireEvent.keyDown(cards[1]!, { key: 'Enter' });
  fireEvent.keyDown(cards[1]!, { key: ' ' });
  fireEvent.keyDown(cards[0]!, { key: 'Escape' });
  expect(open.mock.calls).toEqual([['a'], ['b'], ['b']]);
});
it('缺少处理器的目录不伪装可操作按钮', () => {
  const view = render(<WorkflowGrid items={[{ name: 'a' }]} />);
  const card = view.container.querySelector('[data-asset-id]')!;
  expect(card.getAttribute('role')).toBeNull();
  fireEvent.click(card);
  fireEvent.keyDown(card, { key: 'Enter' });
});
