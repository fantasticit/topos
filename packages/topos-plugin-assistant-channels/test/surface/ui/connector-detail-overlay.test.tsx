import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { openOverlayCount } from '@topos/ui/shared/ui/overlay-registry.js';
import { ConnectorDetail } from '@/surface/ui/ConnectorDetail.js';

afterEach(cleanup);
it('委托的连接详情浮层真实登记账本，切回内联和卸载均释放', () => {
  const before = openOverlayCount();
  const props = { title: '连接详情', onClose: vi.fn(), children: <input /> };
  const view = render(<ConnectorDetail {...props} />);
  expect(openOverlayCount()).toBe(before + 1);
  view.rerender(<ConnectorDetail {...props} inline />);
  expect(openOverlayCount()).toBe(before);
  view.rerender(<ConnectorDetail {...props} />);
  expect(openOverlayCount()).toBe(before + 1);
  view.unmount();
  expect(openOverlayCount()).toBe(before);
});
