/**
 * **按需加载的那几块，空闲时先拉好。**
 *
 * 设置浮层、「我的文件」、目录页、插件页都改成了按需加载，首屏因此少解析约 1.4 MB。
 * 代价是第一次打开时要等一次本地分包加载。空闲时预先拉好：解析挪到了首帧之后的
 * 空闲时间，第一次打开时也不必等。判据：空闲回调来之前一个都不拉，来了之后都拉。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

const loaded = vi.hoisted(() => ({ settings: 0, library: 0 }));

vi.mock('@/app/composition/AppSettings.js', async (importOriginal) => {
  loaded.settings += 1;
  return importOriginal();
});

vi.mock('@/features/library/ui/AppLibrary.js', async (importOriginal) => {
  loaded.library += 1;
  return importOriginal();
});

const { useIdlePreload } = await import('@/app/composition/idle-preload.js');

afterEach(cleanup);

function Probe() {
  useIdlePreload();
  return null;
}

it('空闲回调来之前不拉，来了之后拉', async () => {
  let idle = (): void => undefined;
  const globals = window as unknown as { requestIdleCallback?: (callback: () => void) => number };
  const original = globals.requestIdleCallback;
  globals.requestIdleCallback = (callback) => {
    idle = callback;
    return 1;
  };
  try {
    render(<Probe />);
    expect(loaded).toEqual({ settings: 0, library: 0 });
    idle();
    await vi.waitFor(() => expect(loaded).toEqual({ settings: 1, library: 1 }));
  } finally {
    if (original === undefined) {
      delete globals.requestIdleCallback;
    } else {
      globals.requestIdleCallback = original;
    }
  }
});
