import { afterEach, expect, it, vi } from 'vitest';

import {
  desktopPreferencePortsOf,
  synchronizeDesktopBackground,
} from '@/app/composition/desktop-preferences.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

function bridgeWith(call: HostBridge['call']): HostBridge {
  return {
    call,
    attach: () => undefined,
    subscribe: () => () => undefined,
    close: () => undefined,
    closed: Promise.resolve(),
  };
}

function nativeInvoke() {
  const invoke = vi.fn(async (command: string) => {
    if (command !== 'set_keep_awake') {
      throw new Error(`未注册的原生命令 ${command}`);
    }
  });
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke });
  return invoke;
}

afterEach(() => vi.unstubAllGlobals());

it.each([true, false])('锁屏运行设为 %s 时先应用唤醒锁再保存偏好', async (enabled) => {
  const invoke = nativeInvoke();
  const call = vi.fn(async () => {
    expect(invoke.mock.calls).toEqual([['set_keep_awake', { enabled }]]);
  });
  const dispatch = vi.fn();

  await desktopPreferencePortsOf(bridgeWith(call), dispatch).onSaveKeepAwake!(enabled);

  expect(call.mock.calls).toEqual([['desktop.remember-background', { enabled }]]);
  expect(dispatch.mock.calls).toEqual([[{ type: 'hydrate', keepAwake: enabled }]]);
});

it('保存偏好失败时回滚唤醒锁并保留原设置', async () => {
  const invoke = nativeInvoke();
  const error = new Error('偏好写入失败');
  const call = vi.fn().mockRejectedValue(error);
  const dispatch = vi.fn();

  await expect(
    desktopPreferencePortsOf(bridgeWith(call), dispatch).onSaveKeepAwake!(true),
  ).rejects.toBe(error);

  expect(invoke.mock.calls).toEqual([
    ['set_keep_awake', { enabled: true }],
    ['set_keep_awake', { enabled: false }],
  ]);
  expect(dispatch).not.toHaveBeenCalled();
});

it('启动时无法恢复唤醒锁就撤回已保存的开启偏好', async () => {
  const invoke = nativeInvoke();
  const error = new Error('系统拒绝唤醒锁');
  invoke.mockRejectedValueOnce(error);
  const call = vi.fn(async () => undefined);
  const dispatch = vi.fn();

  await expect(
    synchronizeDesktopBackground({
      globals: window,
      bridge: bridgeWith(call),
      enabled: true,
      dispatch,
    }),
  ).rejects.toBe(error);

  expect(call.mock.calls).toEqual([['desktop.remember-background', { enabled: false }]]);
  expect(invoke).toHaveBeenLastCalledWith('set_keep_awake', { enabled: false });
  expect(dispatch.mock.calls).toEqual([[{ type: 'hydrate', keepAwake: false }]]);
});
