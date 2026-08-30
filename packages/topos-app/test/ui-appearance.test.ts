import { describe, expect, it, vi } from 'vitest';
import { createUiAppearance } from '@/ui-appearance.js';
import { initialState } from '@/app-state.js';

describe('通用外观服务', () => {
  it('快照更新通知订阅者，apply仅转成宿主视觉动作，卸载停止通知', () => {
    const dispatch = vi.fn();
    const state = initialState();
    const service = createUiAppearance(state, dispatch);
    const listener = vi.fn();
    const off = service.subscribe(listener);
    service.apply({ font: 'serif', typeSize: 18, scheme: 'dark' });
    expect(dispatch.mock.calls.map(([action]) => action.type)).toEqual(['appearance', 'scheme']);
    service.update({ ...state, scheme: 'dark' });
    expect(service.snapshot().scheme).toBe('dark');
    expect(listener).toHaveBeenCalledTimes(1);
    off();
    off();
    service.update(state);
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
