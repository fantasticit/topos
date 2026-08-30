import {
  activateKernelPluginDefinition,
  createKernelPluginRegistry,
  createProcessContext,
} from '@topos/core';
import { describe, expect, it, vi } from 'vitest';
import { APP_THEME_BUILTIN_PLUGIN } from '@/builtin-plugin';

const state = vi.hoisted(() => ({
  retain: vi.fn(),
  close: vi.fn(),
  release: vi.fn(),
  changed: undefined as (() => void) | undefined,
}));
vi.mock('@/skin-watch', () => ({
  createSkinWatchPool: (options: { onChange(): void }) => {
    state.changed = options.onChange;
    return {
      retain: () => {
        state.retain();
        return state.release;
      },
      close: state.close,
    };
  },
}));

describe('外观插件进程生命周期', () => {
  it('按订阅者零与非零转换开合监视，广播配置变化，卸载清理订阅及监视', async () => {
    const registry = createKernelPluginRegistry();
    await activateKernelPluginDefinition(registry, APP_THEME_BUILTIN_PLUGIN);
    const process = createProcessContext({ home: '/tmp/topos-theme-lifecycle' });
    const notify = vi.fn();
    const detach = vi.fn();
    let countChanged: ((count: number) => void) | undefined;
    const lifecycle = registry.processLifecycles[0]?.contribution;
    expect(lifecycle).toBeDefined();
    const installation = await lifecycle?.install({
      process,
      adapters: {
        host: {
          observeSubscribers(listener: (count: number) => void) {
            countChanged = listener;
            listener(0);
            return detach;
          },
          notifyConfiguration: notify,
        },
      },
    });
    countChanged?.(1);
    countChanged?.(3);
    expect(state.retain).toHaveBeenCalledTimes(1);
    state.changed?.();
    expect(notify).toHaveBeenCalledWith('desktop');
    countChanged?.(0);
    expect(state.release).toHaveBeenCalledTimes(1);
    countChanged?.(2);
    expect(state.retain).toHaveBeenCalledTimes(2);
    if (typeof installation === 'function') {
      await installation();
    } else {
      await installation?.dispose();
    }
    expect(detach).toHaveBeenCalledTimes(1);
    expect(state.release).toHaveBeenCalledTimes(2);
    expect(state.close).toHaveBeenCalledTimes(1);
    registry.dispose();
    process.dispose();
  });
});
