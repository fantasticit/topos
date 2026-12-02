import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { UsageCenter } from '@/features/diagnostics/ui/UsageCenter.js';

afterEach(cleanup);

it('使用情况一次仅展示当前分区，导航与旧入口定位保持一致', () => {
  const navigate = vi.fn();
  const props = { visible: true, tab: 'usage', section: undefined, navigate, setDirty: vi.fn() };
  const view = render(<UsageCenter {...props} />);
  const visibleSections = () =>
    [...view.container.querySelectorAll<HTMLElement>('section[data-settings-section]')]
      .filter((one) => !one.hidden)
      .map((one) => one.dataset.settingsSection);
  expect(visibleSections()).toEqual(['overview']);
  const tabs = view.getAllByRole('tab');
  fireEvent.click(tabs[1]!);
  expect(navigate).toHaveBeenCalledWith('usage', 'details');
  view.rerender(<UsageCenter {...props} section="details" />);
  expect(visibleSections()).toEqual(['details']);
  view.rerender(<UsageCenter {...props} section="history" />);
  expect(visibleSections()).toEqual(['history']);
});
