import fs from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createProcessContext } from '@topos/core';
import { afterEach, expect, it, vi } from 'vitest';
import { coalescedNotifier, createSkinWatchPool, watchUserSkins } from '@/skin-watch';
import { installThemeWatch } from '@/process-lifecycle';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
it('默认定时器合并通知，关闭后连迟到事件也不会重新安排回调', () => {
  vi.useFakeTimers();
  const onChange = vi.fn();
  const gate = coalescedNotifier({ onChange });
  gate.bump();
  gate.bump();
  vi.runAllTimers();
  expect(onChange).toHaveBeenCalledOnce();
  gate.bump();
  gate.close();
  gate.bump();
  vi.runAllTimers();
  expect(onChange).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});
it('监视器异步错误交还调用方，创建失败降级且能安全关闭', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'theme-watch-error-'));
  const error = new Error('watch failed');
  const report = vi.fn();
  const watcher = fs.watch(home);
  const close = vi.spyOn(watcher, 'close');
  const watch = vi.spyOn(fs, 'watch').mockReturnValue(watcher);
  try {
    const opened = watchUserSkins({ home, onChange: vi.fn(), onError: report });
    watcher.emit('error', error);
    expect(report).toHaveBeenCalledWith(error);
    opened.close();
    expect(close).toHaveBeenCalledOnce();
    watch.mockImplementation(() => {
      throw error;
    });
    const unavailable = watchUserSkins({ home, onChange: vi.fn(), onError: report });
    expect(report).toHaveBeenCalledTimes(2);
    unavailable.close();
    expect(close).toHaveBeenCalledOnce();
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});
it('进程生命周期使用当前数据根，监视失败报告但不阻塞订阅者或退出', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'theme-process-error-'));
  const blocked = path.join(home, 'not-directory');
  await writeFile(blocked, 'file');
  const process = createProcessContext({ home: blocked });
  const stderr = vi.spyOn(globalThis.process.stderr, 'write').mockReturnValue(true);
  let listener: ((count: number) => void) | undefined;
  const detach = vi.fn();
  try {
    expect(installThemeWatch({ process, adapters: {} })).toBeUndefined();
    const stop = installThemeWatch({
      process,
      adapters: {
        host: {
          observeSubscribers(next: (count: number) => void) {
            listener = next;
            return detach;
          },
          notifyConfiguration: vi.fn(),
        },
      },
    });
    listener?.(1);
    expect(stderr).toHaveBeenCalledOnce();
    listener?.(0);
    if (typeof stop === 'function') {
      await stop();
    }
    expect(detach).toHaveBeenCalledOnce();
    const report = vi.fn();
    const pool = createSkinWatchPool({ home: () => blocked, onChange: vi.fn(), report });
    pool.retain();
    pool.close();
    expect(report).toHaveBeenCalledOnce();
  } finally {
    process.dispose();
    await rm(home, { recursive: true, force: true });
  }
});
