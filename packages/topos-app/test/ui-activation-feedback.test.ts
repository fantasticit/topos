import { renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { appUiModuleHost, appUiActivationFailures } from '@/ui-extensions.js';
import { useUiModuleConnections } from '@/use-ui-module-connections.js';

it('模块激活失败通过宿主反馈出口报告，不能只写入内部记录', async () => {
  const error = vi.fn();
  const owner = 'fixture.activation-feedback';
  const view = renderHook(() => useUiModuleConnections(() => ({ feedback: { error } }), []));
  const module = appUiModuleHost.install({
    owner,
    activateUi() {
      throw new Error('activation failed');
    },
  });
  try {
    await expect(module.ready).rejects.toThrow('activation failed');
    await waitFor(() => expect(error).toHaveBeenCalled());
  } finally {
    module.dispose();
    view.unmount();
    appUiActivationFailures.delete(owner);
  }
});
