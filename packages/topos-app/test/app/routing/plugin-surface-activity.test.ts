import { describe, expect, it } from 'vitest';

import {
  createSurfaceActivity,
  runSurfaceRequest,
  SurfaceNotVisibleError,
} from '@/app/routing/plugin-surface-activity.js';

describe('缓存页请求的可见期', () => {
  it('隐藏时立即结束尚未结算的宿主请求等待', async () => {
    const activity = createSurfaceActivity(true);
    let started!: () => void;
    const invoked = new Promise<void>((resolve) => (started = resolve));
    const request = activity.run(() => {
      started();
      return new Promise<unknown>(() => undefined);
    });
    await invoked;

    activity.setVisible(false);

    await expect(request).rejects.toBeInstanceOf(SurfaceNotVisibleError);
  }, 1000);

  it('跨越隐藏期的宿主失败按页面切换取消处理', async () => {
    const activity = createSurfaceActivity(true);
    let reject!: (error: Error) => void;
    let started!: () => void;
    const invoked = new Promise<void>((resolve) => (started = resolve));
    const pending = new Promise<unknown>((_resolve, fail) => (reject = fail));
    const request = activity.run(() => {
      started();
      return pending;
    });
    await invoked;

    activity.setVisible(false);
    activity.setVisible(true);
    reject(new Error('宿主读取失败'));

    await expect(request).rejects.toBeInstanceOf(SurfaceNotVisibleError);
  });

  it('同步操作触发隐藏后抛错仍按取消处理', async () => {
    const activity = createSurfaceActivity(true);
    const request = activity.run((): Promise<unknown> => {
      activity.setVisible(false);
      throw new Error('宿主读取失败');
    });

    await expect(request).rejects.toBeInstanceOf(SurfaceNotVisibleError);
  });

  it('可见期内的宿主失败保留原错误', async () => {
    const activity = createSurfaceActivity(true);
    const error = new Error('宿主读取失败');

    await expect(activity.run(() => Promise.reject(error))).rejects.toBe(error);
    await expect(
      activity.run((): Promise<unknown> => {
        throw error;
      }),
    ).rejects.toBe(error);
  });

  it('可见页发起导航后即使自身隐藏，仍确认导航已接受', async () => {
    const activity = createSurfaceActivity(true);

    await expect(
      runSurfaceRequest(activity, 'navigation.open', () => {
        activity.setVisible(false);
        return Promise.resolve({ accepted: true });
      }),
    ).resolves.toEqual({ accepted: true });

    await expect(
      runSurfaceRequest(activity, 'navigation.open', () => Promise.resolve({ accepted: true })),
    ).rejects.toBeInstanceOf(SurfaceNotVisibleError);
  });

  it('隐藏期发起的导航即使页面立即恢复，也不会在新可见期执行', async () => {
    const activity = createSurfaceActivity(false);
    let invoked = false;
    const request = runSurfaceRequest(activity, 'navigation.open', () => {
      invoked = true;
      return Promise.resolve({ accepted: true });
    });
    activity.setVisible(true);

    await expect(request).rejects.toBeInstanceOf(SurfaceNotVisibleError);
    expect(invoked).toBe(false);
  });
});
