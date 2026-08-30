import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { waitFor, fireEvent } from '@testing-library/react';
import { UI_SLOT_NAMES } from '@topos/ui-extension';
vi.mock('@topos/builtin-plugins/ui', () => ({ BUILTIN_UI_MODULES: [] }));
import { loadPluginSurfaces, disposePluginSurface } from '@/plugin-surface.js';
import { appUiModuleHost, appUiExtensions, appPresentations } from '@/ui-extensions.js';
import { createUiAppearance } from '@/ui-appearance.js';
import { initialState } from '@/app-state.js';
const packages = path.resolve(process.cwd(), '..');
const entries = readdirSync(packages)
  .filter((name) => name.startsWith('topos-plugin-'))
  .map((name) => {
    const root = path.join(packages, name);
    const manifest = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as {
      name: string;
      toposKernel: { registers: { ui: string[] } };
    };
    return { root, manifest };
  });
it.each(entries)(
  '独立发行界面入口可由真实App动态装载路径激活：$manifest.name',
  async ({ root, manifest }) => {
    const owner = manifest.name;
    const released = vi.fn();
    try {
      const outcomes = await loadPluginSurfaces({
        plugins: [
          { id: owner, loaded: true, state: 'trusted', registers: manifest.toposKernel.registers },
        ],
        probe: async () => 200,
        importModule: async () =>
          import(
            /* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(readFileSync(path.join(root, manifest.toposKernel.registers.ui[0]!), 'utf8')).toString('base64')}`
          ),
        loadStyle: async (url) => {
          const part = decodeURIComponent(new URL(url).pathname.split('/').at(-1)!);
          expect(readFileSync(path.join(root, part), 'utf8')).toBeTypeOf('string');
          return released;
        },
      });
      expect(outcomes).toEqual([{ pluginId: owner, loaded: true, absent: false }]);
      const module = appUiModuleHost.module(owner);
      expect(module?.owner).toBe(owner);
      expect(
        UI_SLOT_NAMES.flatMap((slot) => appUiExtensions.list(slot)).some(
          (item) => item.owner === owner,
        ) || Object.keys(module?.presentation?.tools ?? {}).length > 0,
      ).toBe(true);
      for (const key of Object.keys(module?.presentation?.tools ?? {})) {
        expect(appPresentations.tool(key)?.owner).toBe(owner);
      }
      if (owner === '@topos/plugin-artifact') {
        const icon = appUiExtensions
          .list('nav.item')
          .find((item) => item.owner === owner)!.mountIcon!;
        const container = document.createElement('div');
        document.body.append(container);
        const handle = icon(container, {}, { owner, services: {} });
        await waitFor(() => expect(container.querySelector('svg')).not.toBeNull());
        if (typeof handle === 'function') {
          handle();
        } else {
          handle?.dispose();
        }
        await waitFor(() => expect(container.childNodes.length).toBe(0));
        container.remove();
      }
      if (owner === '@topos/plugin-context') {
        const state = initialState();
        const appearance = createUiAppearance({ ...state, scheme: 'dark' }, vi.fn());
        const unsubscribe = vi.fn();
        const subscribeOriginal = appearance.subscribe.bind(appearance);
        const subscribe = vi.spyOn(appearance, 'subscribe');
        subscribe.mockImplementation((listener) => {
          const off = subscribeOriginal(listener);
          return () => {
            unsubscribe();
            off();
          };
        });
        const readAppearance = vi.spyOn(appearance, 'snapshot');
        const contribution = appUiExtensions
          .list('composer.action')
          .find((item) => item.owner === owner)!;
        const container = document.createElement('div');
        document.body.append(container);
        const call = vi.fn(async () => ({ estimatedTokens: 50, limitTokens: 100, parts: [] }));
        const handle = contribution.mount(
          container,
          { workspaceId: 'fixture-w', sessionId: 'fixture-s' },
          { owner, services: { control: { call }, appearance } },
        );
        await waitFor(() =>
          expect(container.querySelector('[data-context-usage-trigger]')).not.toBeNull(),
        );
        await waitFor(() => expect(subscribe).toHaveBeenCalledOnce());
        readAppearance.mockClear();
        appearance.update({ ...state, scheme: 'light' });
        await waitFor(() => expect(readAppearance).toHaveBeenCalled());
        fireEvent.click(container.querySelector('[data-context-usage-trigger]')!);
        await waitFor(() =>
          expect(call).toHaveBeenCalledWith(`${owner}.usage`, {
            workspaceId: 'fixture-w',
            sessionId: 'fixture-s',
          }),
        );
        if (typeof handle === 'function') {
          handle();
        } else {
          handle?.dispose();
        }
        await waitFor(() => expect(container.childNodes.length).toBe(0));
        expect(unsubscribe).toHaveBeenCalledOnce();
        container.remove();
      }
      disposePluginSurface(owner);
      expect(appUiModuleHost.module(owner)).toBeUndefined();
      expect(
        UI_SLOT_NAMES.flatMap((slot) => appUiExtensions.list(slot)).filter(
          (item) => item.owner === owner,
        ),
      ).toEqual([]);
      expect(released).toHaveBeenCalledOnce();
    } finally {
      disposePluginSurface(owner);
    }
  },
  20000,
);
