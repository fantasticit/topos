import { useLayoutEffect, useRef, type RefObject } from 'react';

import type { SurfaceTopicBridge } from './plugin-surface-topics.js';

/** 缓存页保留会话，但隐藏期不接受平台调用，也不交付跨越隐藏期的迟到结果。 */
export interface SurfaceActivity {
  setVisible(visible: boolean): void;
  isVisible(): boolean;
  run<T>(operation: () => Promise<T>): Promise<T>;
}

/** 页面切换取消的请求可由首次挂载在返回后重试。 */
export class SurfaceNotVisibleError extends Error {
  override readonly name = 'SurfaceNotVisibleError';
}

/** 主题请求只更改本地订阅意图；真正连接宿主由主题桥的可见性控制。 */
export function runSurfaceRequest<T>(
  activity: SurfaceActivity,
  capability: string,
  operation: () => Promise<T>,
): Promise<T> {
  if (capability === 'topic.subscribe' || capability === 'topic.unsubscribe') {
    return operation();
  }
  if (capability === 'navigation.open' || capability === 'navigation.history') {
    // 导航由当前页面主动发起，成功后会隐藏自身；只在执行前核验可见性。
    if (!activity.isVisible()) {
      return Promise.reject(new SurfaceNotVisibleError('界面隐藏期间不可执行此操作。'));
    }
    try {
      return operation();
    } catch (error) {
      return Promise.reject(error);
    }
  }
  return activity.run(operation);
}

export function useSurfaceActivity(
  active: boolean,
  visible: boolean,
  topics: RefObject<SurfaceTopicBridge | undefined>,
): SurfaceActivity {
  const ref = useRef<SurfaceActivity | null>(null);
  ref.current ??= createSurfaceActivity(active && visible);
  useLayoutEffect(() => {
    const activity = ref.current;
    if (activity === null) {
      return;
    }
    const shown = active && visible;
    activity.setVisible(shown);
    if (shown) {
      topics.current?.resume();
    } else {
      topics.current?.suspend();
    }
    return () => activity.setVisible(false);
  }, [active, visible, topics]);
  return ref.current;
}

export function createSurfaceActivity(initialVisible: boolean): SurfaceActivity {
  let visible = initialVisible;
  let epoch = 0;
  const inFlight = new Set<() => void>();
  return {
    setVisible(next) {
      if (visible !== next) {
        visible = next;
        epoch += 1;
        if (!next) {
          for (const cancel of inFlight) {
            cancel();
          }
          inFlight.clear();
        }
      }
    },
    isVisible: () => visible,
    run(operation) {
      if (!visible) {
        return Promise.reject(new SurfaceNotVisibleError('界面隐藏期间不可执行此操作。'));
      }
      const started = epoch;
      const assertCurrent = () => {
        if (!visible || epoch !== started) {
          throw new SurfaceNotVisibleError('界面已切换，请返回后重试。');
        }
      };
      let cancel!: () => void;
      const interrupted = new Promise<never>((_resolve, reject) => {
        cancel = () => reject(new SurfaceNotVisibleError('界面已切换，请返回后重试。'));
      });
      inFlight.add(cancel);
      const request = Promise.resolve().then(() => {
        assertCurrent();
        return operation();
      });
      return Promise.race([
        request.then(
          (value) => {
            assertCurrent();
            return value;
          },
          (error: unknown) => {
            assertCurrent();
            throw error;
          },
        ),
        interrupted,
      ]).finally(() => inFlight.delete(cancel));
    },
  };
}
