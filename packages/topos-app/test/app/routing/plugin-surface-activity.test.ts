import { describe, expect, it } from 'vitest';

import {
  createSurfaceActivity,
  SurfaceNotVisibleError,
} from '@/app/routing/plugin-surface-activity.js';

describe('缓存页请求的可见期', () => {
  it('隐藏时立即结束尚未结算的宿主请求等待', async () => {
    const activity = createSurfaceActivity(true);
    const request = activity.run(() => new Promise<unknown>(() => undefined));

    activity.setVisible(false);

    await expect(request).rejects.toBeInstanceOf(SurfaceNotVisibleError);
  }, 1000);

  it('跨越隐藏期的宿主失败按页面切换取消处理', async () => {
    const activity = createSurfaceActivity(true);
    let reject!: (error: Error) => void;
    const request = activity.run(() => new Promise<unknown>((_resolve, fail) => (reject = fail)));

    activity.setVisible(false);
    activity.setVisible(true);
    reject(new Error('宿主读取失败'));

    await expect(request).rejects.toBeInstanceOf(SurfaceNotVisibleError);
  });

  it('可见期内的宿主失败保留原错误', async () => {
    const activity = createSurfaceActivity(true);
    const error = new Error('宿主读取失败');

    await expect(activity.run(() => Promise.reject(error))).rejects.toBe(error);
  });
});
