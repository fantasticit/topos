import { createElement, Fragment, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';

interface RootState {
  readonly root: Root;
  generation: number;
  pending: boolean;
}
const roots = new WeakMap<HTMLElement, RootState>();

/**
 * 可选React适配器，主入口不依赖React。宿主提交时只撤销句柄，下一微任务释放子根。
 * 同容器即时重挂复用底层根、换Fragment键，既避免重复createRoot又不继承旧组件状态。
 */
export function createUiReactRoot(container: HTMLElement): Pick<Root, 'render' | 'unmount'> {
  const existing = roots.get(container);
  if (existing !== undefined && !existing.pending) {
    throw new Error('界面容器已有活动的React根。');
  }
  const state = existing ?? { root: createRoot(container), generation: 0, pending: false };
  state.pending = false;
  const generation = ++state.generation;
  roots.set(container, state);
  let disposed = false;
  return {
    render(children: ReactNode) {
      if (disposed || generation !== state.generation) {
        throw new Error('界面根已释放。');
      }
      state.root.render(createElement(Fragment, { key: generation }, children));
    },
    unmount() {
      if (disposed) {
        return;
      }
      disposed = true;
      state.pending = true;
      queueMicrotask(() => {
        if (state.generation !== generation || !state.pending) {
          return;
        }
        roots.delete(container);
        state.root.unmount();
      });
    },
  };
}
