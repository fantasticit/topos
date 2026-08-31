import type { UiAppearance, UiMount } from '@topos/ui-extension';
import { disposePluginSurface, loadPluginSurfaces } from '@/plugin-surface.js';
import { loadPluginStylesheet } from '@/plugin-ui-module.js';
import { appUiExtensions, appUiModuleHost } from '@/ui-extensions.js';
import { createUiAppearance } from '@/ui-appearance.js';
import { initialState } from '@/app-state.js';
import 'antd/dist/reset.css';

const owners = ['@topos/plugin-context', '@topos/plugin-artifact'];
const status = {
  phase: 'loading',
  loaded: [] as string[],
  calls: [] as { method: string; params: unknown }[],
  scheme: 'dark',
  subscribers: 0,
  appearanceReads: 0,
  themeNotifications: 0,
  styles: 0,
  contextMounted: false,
  iconMounted: false,
  remainingModules: 0,
  error: '',
};

function element(id: string): HTMLElement {
  const node = document.getElementById(id);
  if (node === null) {
    throw new Error(`验收页面缺少容器 ${id}。`);
  }
  return node;
}

function renderStatus(): void {
  element('status').textContent = JSON.stringify(status, null, 2);
}

function waitUntil(predicate: () => boolean): Promise<void> {
  const deadline = performance.now() + 10000;
  return new Promise((resolve, reject) => {
    const check = (): void => {
      if (predicate()) {
        resolve();
      } else if (performance.now() >= deadline) {
        reject(new Error('浏览器验收等待可观察行为超时。'));
      } else {
        requestAnimationFrame(check);
      }
    };
    check();
  });
}

function assetUrl(url: string): string {
  return `/fixture-assets/${new URL(url).pathname.split('/').slice(-2).join('/')}`;
}

function release(handle: ReturnType<UiMount>): void {
  if (typeof handle === 'function') {
    handle();
  } else {
    handle?.dispose();
  }
}

function failure(error: unknown): void {
  status.phase = 'failed';
  status.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  renderStatus();
}

const state = initialState();
const appearance = createUiAppearance({ ...state, scheme: 'dark' }, () => undefined);
const observedAppearance: UiAppearance = {
  ...appearance,
  snapshot() {
    status.appearanceReads += 1;
    renderStatus();
    return appearance.snapshot();
  },
  subscribe(listener) {
    status.subscribers += 1;
    renderStatus();
    const off = appearance.subscribe(() => {
      status.themeNotifications += 1;
      listener();
      renderStatus();
    });
    return () => {
      status.subscribers -= 1;
      off();
      renderStatus();
    };
  },
};

async function start(): Promise<void> {
  renderStatus();
  const outcomes = await loadPluginSurfaces({
    plugins: owners.map((id) => ({
      id,
      loaded: true,
      state: 'trusted' as const,
      registers: { ui: ['dist/ui/bundle.js'] },
    })),
    probe: async (url) => (await fetch(assetUrl(url))).status,
    importModule: (url) => import(/* @vite-ignore */ assetUrl(url)),
    loadStyle: async (url) => {
      const off = await loadPluginStylesheet(assetUrl(url));
      status.styles += 1;
      return () => {
        off();
        status.styles -= 1;
        renderStatus();
      };
    },
  });
  const failed = outcomes.find((outcome) => !outcome.loaded);
  if (failed !== undefined) {
    throw new Error(JSON.stringify(failed));
  }
  status.loaded = outcomes.map((outcome) => outcome.pluginId);
  const context = appUiExtensions.list('composer.action').find((one) => one.owner === owners[0]);
  const artifact = appUiExtensions.list('nav.item').find((one) => one.owner === owners[1]);
  if (context === undefined || artifact?.mountIcon === undefined) {
    throw new Error('真实插件尚未注册预期的操作或导航座位。');
  }
  const contextHandle = context.mount(
    element('context'),
    { workspaceId: 'fixture-w', sessionId: 'fixture-s' },
    {
      owner: owners[0]!,
      services: {
        appearance: observedAppearance,
        control: {
          async call(method, params) {
            status.calls.push({ method, params });
            renderStatus();
            return {
              estimatedTokens: 50,
              limitTokens: 100,
              limitSource: 'configured',
              unsizedBlobs: 0,
              parts: [],
            };
          },
        },
      },
    },
  );
  const iconHandle = artifact.mountIcon(
    element('artifact'),
    {},
    {
      owner: owners[1]!,
      services: { appearance: observedAppearance },
    },
  );
  await waitUntil(
    () =>
      element('context').querySelector('button') !== null &&
      element('artifact').querySelector('svg') !== null &&
      status.subscribers === 2,
  );
  status.contextMounted = true;
  status.iconMounted = true;
  status.phase = 'ready';
  renderStatus();
  element('theme').removeAttribute('disabled');
  element('dispose').removeAttribute('disabled');
  element('theme').onclick = () => {
    status.scheme = status.scheme === 'dark' ? 'light' : 'dark';
    appearance.update({ ...state, scheme: status.scheme as 'light' | 'dark' });
    renderStatus();
  };
  element('dispose').onclick = () => {
    void (async () => {
      release(contextHandle);
      release(iconHandle);
      owners.forEach(disposePluginSurface);
      await waitUntil(
        () =>
          element('context').childNodes.length === 0 &&
          element('artifact').childNodes.length === 0 &&
          status.subscribers === 0,
      );
      status.contextMounted = false;
      status.iconMounted = false;
      status.remainingModules = owners.filter(
        (owner) => appUiModuleHost.module(owner) !== undefined,
      ).length;
      status.phase = 'disposed';
      element('theme').setAttribute('disabled', '');
      element('dispose').setAttribute('disabled', '');
      renderStatus();
    })().catch(failure);
  };
}

void start().catch(failure);
