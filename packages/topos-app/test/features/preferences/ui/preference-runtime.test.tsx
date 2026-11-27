import { migrateDesktopBindings } from '@/features/preferences/data/desktop-shortcuts.js';
import { loadAppShortcuts } from '@/features/preferences/data/shortcut-storage.js';
import { StrictMode } from 'react';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PreferenceRuntime } from '@/features/preferences/ui/PreferenceRuntime.js';
import { DEFAULT_APPEARANCE } from '@/shared/theme/appearance.js';
import { DEFAULT_APP_SHORTCUTS } from '@/features/preferences/model/app-shortcuts.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

afterEach(cleanup);

it('开发重复挂载后仍从宿主恢复快捷键，隐私握手失败不揭开内容或接受合成恢复输入', async () => {
  const call = vi.fn(async (method: string) => {
    if (method === 'desktop.privacy.register') {
      throw new Error('offline');
    }
    if (method === 'desktop.shortcuts.migrate') {
      return { bindings: DEFAULT_APP_SHORTCUTS };
    }
    if (method === 'desktop.background.read') {
      return [];
    }
    return {};
  });
  const unsubscribe = vi.fn();
  const bridge = { call, subscribe: () => unsubscribe } as unknown as HostBridge;
  const dispatch = vi.fn();
  const content = document.createElement('button');
  document.body.append(content);
  const view = render(
    <StrictMode>
      <PreferenceRuntime
        initializeBindings={(current) =>
          migrateDesktopBindings(
            (method, params) => current.call(method, params),
            loadAppShortcuts(),
          )
        }
        bridge={bridge}
        appearance={{ ...DEFAULT_APPEARANCE, scheme: 'light' }}
        dispatch={dispatch}
        onNew={vi.fn()}
      />
    </StrictMode>,
  );
  try {
    await waitFor(() =>
      expect(dispatch).toHaveBeenCalledWith({
        type: 'app-shortcuts',
        shortcuts: DEFAULT_APP_SHORTCUTS,
      }),
    );
    expect(content.inert).toBe(true);
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    await act(async () => {
      fireEvent.keyDown(window, { key: 'a', code: 'KeyA' });
    });
    expect(call.mock.calls.some(([method]) => method === 'desktop.privacy.input')).toBe(false);
    view.unmount();
    expect(content.inert).toBe(undefined);
    expect(unsubscribe).toHaveBeenCalledTimes(4);
  } finally {
    content.remove();
  }
});
