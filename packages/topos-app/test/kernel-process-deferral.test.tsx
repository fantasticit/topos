import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { KernelPluginPane } from '@/KernelPluginPane.js';
import { kernelListingOf } from '@/kernel-plugin-commands.js';
afterEach(cleanup);
it('宿主返回延期事实后插件卡片显示待重启，不宣称已加载', () => {
  const listing = kernelListingOf({
    plugins: [
      {
        id: 'fixture',
        root: '/plugins/fixture',
        digest: 'sha256:fixture',
        registers: {},
        state: 'trusted',
        loaded: false,
        restartRequired: true,
      },
    ],
  });
  render(<KernelPluginPane plugins={listing.plugins} />);
  expect(document.querySelector('[data-kernel-badge="restart-required"]')).not.toBeNull();
  expect(document.querySelector('[data-kernel-badge="loaded"]')).toBeNull();
});
