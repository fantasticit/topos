import { renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import {
  appUiModuleHost,
  appUiActivationFailures,
  appUiActivationWarnings,
  appPresentations,
} from '@/ui-extensions.js';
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

it('图标降级注册仍成功，只进入警告出口，不误报整个插件加载失败', () => {
  const error = vi.fn();
  const warning = vi.fn();
  const owner = 'fixture.icon-warning';
  const view = renderHook(() =>
    useUiModuleConnections(() => ({ feedback: { error, warning } }), []),
  );
  const off = appPresentations.register(owner, {
    tools: {
      fixture_icon_warning: {
        label: '探针',
        tone: 'cyan',
        icon: 'unregistered-icon',
        output: 'plain',
      },
    },
  });
  try {
    expect(appPresentations.tool('fixture_icon_warning')?.owner).toBe(owner);
    expect(warning).toHaveBeenCalledTimes(1);
    expect(error).not.toHaveBeenCalled();
    expect(appUiActivationWarnings.has(owner)).toBe(true);
    expect(appUiActivationFailures.has(owner)).toBe(false);
  } finally {
    off();
    view.unmount();
    appUiActivationWarnings.delete(owner);
  }
});

it('旧宿主没有警告出口时保留降级记录，不改走错误出口', () => {
  const error = vi.fn();
  const owner = 'fixture.legacy-feedback';
  const view = renderHook(() => useUiModuleConnections(() => ({ feedback: { error } }), []));
  const off = appPresentations.register(owner, {
    tools: {
      fixture_legacy_warning: {
        label: '探针',
        tone: 'cyan',
        icon: 'unregistered-icon',
        output: 'plain',
      },
    },
  });
  try {
    expect(error).not.toHaveBeenCalled();
    expect(appUiActivationWarnings.has(owner)).toBe(true);
  } finally {
    off();
    view.unmount();
    appUiActivationWarnings.delete(owner);
  }
});
