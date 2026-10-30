/**
 * 插件界面保留的真浏览器验收台：真实的承载器与统一保留层，桥经 HTTP 打到用例进程里的假宿主
 * （签发、续期、吊销与按凭证交付资源都在那边，时间取页面的时钟）。只讲平台协议，不认任何插件。
 */
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';

import { PluginSurfaceHost } from '@/app/routing/PluginSurfaceHost.js';
import type { PluginSurfaceBridge } from '@/app/routing/plugin-surface-host-types.js';
import {
  RetainedSurfaceFrame,
  SurfaceRetentionProvider,
  useRetainedSurfaces,
} from '@/app/routing/surface-retention.js';
import type { PluginCatalogSurface } from '@/features/capabilities/data/index.js';

interface FixtureControls {
  show(id: string): void;
  disconnect(): void;
  reconnect(): void;
  disable(id: string): void;
  loads(): Record<string, number>;
  probe(id: string): Promise<boolean>;
  /** 让 iframe 文档滚到 `y`（不给只读），答复它此刻的滚动位置。 */
  scroll(id: string, y?: number): Promise<number>;
}

declare global {
  interface Window {
    fixture?: FixtureControls;
  }
}

function makeBridge(): PluginSurfaceBridge {
  return {
    previewOrigin: location.origin,
    call: async (method, params) => {
      const response = await fetch('/__fake-host', {
        method: 'POST',
        body: JSON.stringify({ method, params, now: Date.now() }),
      });
      const body = (await response.json()) as {
        result?: unknown;
        error?: { message: string; data?: unknown };
      };
      if (body.error !== undefined) {
        throw Object.assign(new Error(body.error.message), { data: body.error.data });
      }
      return body.result;
    },
  };
}

function surfaceOf(id: string): PluginCatalogSurface {
  return {
    pluginId: '@fixture/retention',
    pluginState: 'active',
    id,
    title: `示例界面${id}`,
    icon: 'puzzle',
    slot: 'route',
    layout: 'page',
    lifecycle: 'runtime',
    execution: id.startsWith('e') ? 'embedded' : 'isolated',
  };
}

const loads: Record<string, number> = {};
const probes = new Map<number, (ok: boolean) => void>();
const scrolls = new Map<number, (y: number) => void>();
let probeSeq = 0;
window.addEventListener('message', (event) => {
  const data = event.data as {
    kind?: string;
    surfaceId?: string;
    n?: number;
    ok?: boolean;
    y?: number;
  };
  if (data.kind === 'fixture.loaded' && data.surfaceId !== undefined) {
    loads[data.surfaceId] = (loads[data.surfaceId] ?? 0) + 1;
  }
  if (data.kind === 'fixture.probed' && data.n !== undefined) {
    probes.get(data.n)?.(data.ok === true);
  }
  if (data.kind === 'fixture.scrolled' && data.n !== undefined) {
    scrolls.get(data.n)?.(data.y ?? -1);
  }
});

function Harness() {
  const [active, setActive] = useState('a');
  const [bridge, setBridge] = useState<PluginSurfaceBridge | undefined>(makeBridge);
  const [available, setAvailable] = useState(['a', 'b', 'e']);
  useEffect(() => {
    window.fixture = {
      show: setActive,
      disconnect: () => setBridge(undefined),
      reconnect: () => setBridge(makeBridge()),
      disable: (id) => setAvailable((previous) => previous.filter((one) => one !== id)),
      loads: () => ({ ...loads }),
      probe: (id) =>
        new Promise<boolean>((resolve) => {
          const frame = document.querySelector<HTMLIFrameElement>(
            `iframe[data-plugin-surface="${id}"]`,
          );
          probeSeq += 1;
          probes.set(probeSeq, resolve);
          frame?.contentWindow?.postMessage(
            { kind: 'fixture.probe', n: probeSeq, now: Date.now() },
            '*',
          );
        }),
      scroll: (id, y) =>
        new Promise<number>((resolve) => {
          const frame = document.querySelector<HTMLIFrameElement>(
            `iframe[data-plugin-surface="${id}"]`,
          );
          probeSeq += 1;
          scrolls.set(probeSeq, resolve);
          frame?.contentWindow?.postMessage({ kind: 'fixture.scroll', n: probeSeq, y }, '*');
        }),
    };
  }, []);
  const candidates = available.map((id) => ({ key: id, identity: id, value: surfaceOf(id) }));
  const retained = useRetainedSurfaces(active, candidates);
  return retained.map((entry) => (
    <RetainedSurfaceFrame key={entry.key} visible={entry.visible}>
      <div style={{ height: 400 }}>
        <PluginSurfaceHost active visible={entry.visible} bridge={bridge} surface={entry.value} />
      </div>
    </RetainedSurfaceFrame>
  ));
}

createRoot(document.getElementById('root') as HTMLElement).render(
  <SurfaceRetentionProvider>
    <Harness />
  </SurfaceRetentionProvider>,
);
