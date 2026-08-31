import { act, fireEvent } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createUiExtensionRegistry, type UiAppearance } from '@topos/ui-extension';
import { activateUi, owner } from '@/ui/index.js';

describe('主题插件挂载', () => {
  it('通过通用外观端口改字体和模式，并在卸载时释放订阅', async () => {
    const registry = createUiExtensionRegistry();
    await registry.activate(owner, activateUi);
    const contribution = registry.list('settings.section')[0]!;
    const theme = {
      schemaVersion: 1 as const,
      id: 'native',
      name: 'native',
      origin: 'native' as const,
      appearance: 'light' as const,
      hero: null,
      colors: { accent: '', secondary: '', surface: '', text: '' },
    };
    const snapshot = {
      scheme: 'light' as const,
      font: 'serif',
      typeSize: 14,
      theme,
      themes: [],
      nativeThemes: [theme],
    };
    const listeners = new Set<() => void>();
    const service: UiAppearance = {
      snapshot: () => snapshot,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      apply: vi.fn(),
      importImage: async () => undefined,
    };
    const container = document.createElement('div');
    document.body.append(container);
    let dispose: void | (() => void) | { update(input: unknown): void; dispose(): void };
    await act(async () => {
      dispose = contribution.mount(container, {}, { owner, services: { appearance: service } });
    });
    fireEvent.change(container.querySelector('[data-appearance-font]')!, {
      target: { value: 'monospace' },
    });
    fireEvent.click(container.querySelector('[data-scheme-toggle]')!);
    expect(service.apply).toHaveBeenCalledWith({ font: 'monospace' });
    expect(service.apply).toHaveBeenCalledWith({ scheme: 'dark' });
    expect(listeners.size).toBeGreaterThan(0);
    await act(async () => {
      if (typeof dispose === 'function') {
        dispose();
      } else {
        dispose?.dispose();
      }
    });
    expect(listeners.size).toBe(0);
    expect(container.childElementCount).toBe(0);
    container.remove();
  });
});
