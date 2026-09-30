import { useEffect, useRef, useState } from 'react';

import type { PluginCatalogSurface } from '@/features/capabilities/data/plugin-catalog.js';

import styles from './plugin-surface-host.module.css';

interface SurfaceSession {
  readonly path: string;
  readonly nonce: string;
  readonly generation: number;
}

interface PluginSurfaceHostProps {
  readonly active: boolean;
  readonly bridge?: PluginSurfaceBridge | undefined;
  readonly surface: PluginCatalogSurface;
}

interface PluginSurfaceBridge {
  readonly previewOrigin?: string | undefined;
  call(method: string, params?: Record<string, unknown>): Promise<unknown>;
}

function sessionOf(value: unknown): SurfaceSession | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const row = value as Record<string, unknown>;
  return typeof row.path === 'string' &&
    typeof row.nonce === 'string' &&
    typeof row.generation === 'number'
    ? { path: row.path, nonce: row.nonce, generation: row.generation }
    : null;
}

function surfaceUrl(bridge: PluginSurfaceBridge, path: string): string | null {
  if (bridge.previewOrigin === undefined) {
    return null;
  }
  try {
    return new URL(path, bridge.previewOrigin).toString();
  } catch {
    return null;
  }
}

function requestOf(
  value: unknown,
): { readonly requestId: string; readonly capability: string; readonly input: unknown } | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const row = value as Record<string, unknown>;
  return row.kind === 'topos.surface.request' &&
    typeof row.requestId === 'string' &&
    typeof row.capability === 'string'
    ? { requestId: row.requestId, capability: row.capability, input: row.input }
    : null;
}

function bindPort(
  port: MessagePort,
  bridge: PluginSurfaceBridge,
  surface: PluginCatalogSurface,
): void {
  port.onmessage = (event) => {
    const request = requestOf(event.data);
    if (request === null) {
      return;
    }
    void bridge
      .call('plugin.call', {
        pluginId: surface.pluginId,
        method: request.capability,
        params: request.input,
      })
      .then(
        (value) =>
          port.postMessage({
            kind: 'topos.surface.response',
            requestId: request.requestId,
            outcome: { ok: true, value },
          }),
        () =>
          port.postMessage({
            kind: 'topos.surface.response',
            requestId: request.requestId,
            outcome: {
              ok: false,
              code: 'PLUGIN_SURFACE_REQUEST_FAILED',
              message: '该操作未能完成。请检查插件状态后重试。',
            },
          }),
      );
  };
  port.start();
}

export function PluginSurfaceHost(props: PluginSurfaceHostProps) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [session, setSession] = useState<SurfaceSession | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setSession(null);
    setFailed(false);
    if (!props.active || props.bridge === undefined) {
      return;
    }
    let disposed = false;
    void props.bridge
      .call('plugin.surface.open', {
        pluginId: props.surface.pluginId,
        surfaceId: props.surface.id,
      })
      .then((value) => {
        const parsed = sessionOf(value);
        if (
          !disposed &&
          parsed !== null &&
          surfaceUrl(props.bridge as PluginSurfaceBridge, parsed.path) !== null
        ) {
          setSession(parsed);
          return;
        }
        if (!disposed) {
          setFailed(true);
        }
      })
      .catch(() => {
        if (!disposed) {
          setFailed(true);
        }
      });
    return () => {
      disposed = true;
    };
  }, [props.active, props.bridge, props.surface.id, props.surface.pluginId]);

  useEffect(() => {
    if (session === null || props.bridge === undefined) {
      return;
    }
    let port: MessagePort | undefined;
    const connect = (event: MessageEvent) => {
      const data = event.data as { kind?: unknown; nonce?: unknown } | null;
      if (
        event.source !== frame.current?.contentWindow ||
        data?.kind !== 'topos.surface.connect' ||
        data.nonce !== session.nonce
      ) {
        return;
      }
      window.removeEventListener('message', connect);
      const channel = new MessageChannel();
      port = channel.port1;
      bindPort(port, props.bridge as PluginSurfaceBridge, props.surface);
      frame.current?.contentWindow?.postMessage(
        {
          kind: 'topos.surface.connected',
          protocol: { major: 1, minor: 0 },
          surfaceId: props.surface.id,
          generation: session.generation,
        },
        '*',
        [channel.port2],
      );
    };
    window.addEventListener('message', connect);
    return () => {
      window.removeEventListener('message', connect);
      port?.close();
    };
  }, [props.bridge, props.surface, session]);

  if (!props.active) {
    return null;
  }
  if (props.bridge === undefined) {
    return <SurfaceState state="degraded" text="后台服务连接中断。重新连接后将恢复此界面。" />;
  }
  if (failed) {
    return <SurfaceState state="failed" text="插件界面未能打开。请返回插件页检查状态后重试。" />;
  }
  if (session === null) {
    return <SurfaceState state="loading" text="正在载入插件界面…" />;
  }
  const src = surfaceUrl(props.bridge, session.path);
  return src === null ? (
    <SurfaceState state="failed" text="插件界面地址无效。请返回插件页后重试。" />
  ) : (
    <iframe
      ref={frame}
      className={styles.frame}
      data-plugin-surface={props.surface.id}
      sandbox="allow-scripts"
      src={src}
      title={props.surface.title}
    />
  );
}

function SurfaceState(props: { readonly state: string; readonly text: string }) {
  return (
    <section
      aria-live="polite"
      className={styles.state}
      data-surface-state={props.state}
      role={props.state === 'failed' ? 'alert' : 'status'}
    >
      <p>{props.text}</p>
    </section>
  );
}
