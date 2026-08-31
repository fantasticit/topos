import { act } from '@testing-library/react';
import { expect, it } from 'vitest';
import { createUiExtensionRegistry, type UiMountHandle } from '@topos/ui-extension';
import { registerStatistics } from '@/ui/statistics.js';
it('统计贡献真实挂载排序限量，输入更新与清理保留生命周期', async () => {
  const owner = '@topos/plugin-subagent';
  const registry = createUiExtensionRegistry();
  await registry.activate(owner, registerStatistics);
  const node = document.createElement('div');
  let handle: UiMountHandle | undefined;
  const input = {
    statistics: {
      plugins: {
        [owner]: {
          experts: Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`p${i}`, 10 ** i])),
          reports: { total: 100000000 },
        },
      },
    },
  };
  await act(async () => {
    handle = registry
      .list('panes.action')[0]!
      .mount(node, input, { owner, services: {} }) as UiMountHandle;
  });
  expect(node.querySelectorAll('[data-rank-item]')).toHaveLength(8);
  expect(node.querySelector('[data-rank-item]')?.getAttribute('data-name')).toBe('p9');
  await act(async () =>
    handle?.update({
      statistics: { plugins: { [owner]: { experts: { zero: 0 }, reports: { total: 10000 } } } },
    }),
  );
  expect(node.querySelector('[data-rank-item]')?.getAttribute('data-value')).toBe('0');
  await act(async () => handle?.update({}));
  expect(node.querySelector('[data-rank-item]')).toBeNull();
  await act(async () => handle?.dispose());
  expect(node.childElementCount).toBe(0);
});
