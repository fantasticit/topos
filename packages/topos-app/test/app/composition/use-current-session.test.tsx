import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { initialState } from '@/app/composition/app-state.js';
import { useCurrentSession } from '@/app/composition/use-current-session.js';

afterEach(() => {
  cleanup();
  delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
});

describe('桌面宠物插件生命周期', () => {
  it('插件停用时立即隐藏独立桌面宠物窗口', async () => {
    const invoke = vi.fn(async () => undefined);
    (window as unknown as { __TAURI_INTERNALS__: { invoke: typeof invoke } }).__TAURI_INTERNALS__ =
      {
        invoke,
      };

    renderHook(() =>
      useCurrentSession(
        initialState(),
        [],
        () => undefined,
        () => undefined,
        false,
      ),
    );

    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('set_desktop_pet_visible', { visible: false }),
    );
  });
});
