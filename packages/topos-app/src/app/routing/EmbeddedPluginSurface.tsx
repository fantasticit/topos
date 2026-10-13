import { useEffect, useRef } from 'react';
import type { SurfaceReport, SurfaceTopicPush } from '@topos/plugin-contract';

import type { PluginCatalogSurface } from '@/features/capabilities/data/index.js';

import {
  createEmbeddedSurfaceClient,
  type EmbeddedSurfaceClient,
} from './plugin-surface-embedded-client.js';
import type { SurfaceChannel } from './plugin-surface-port.js';
import { createSurfaceTopicBridge, type SurfaceTopicSource } from './plugin-surface-topics.js';
import styles from './plugin-surface-host.module.css';

export interface EmbeddedSurfaceModule {
  readonly __toposSurfaceCss?: string | undefined;
  readonly [name: string]: unknown;
}

interface EmbeddedPluginSurfaceProps {
  readonly exportName: string;
  readonly instances?: readonly { readonly key: string; readonly payload: unknown }[] | undefined;
  readonly loadModule: (url: string) => Promise<EmbeddedSurfaceModule>;
  readonly onFailure: () => void;
  readonly onReady: () => void;
  readonly perform: (
    request: { readonly capability: string; readonly input: Record<string, unknown> },
    channel: SurfaceChannel,
  ) => Promise<unknown>;
  readonly source: SurfaceTopicSource;
  readonly src: string;
  readonly surface: PluginCatalogSurface;
  readonly onDismiss?: (() => boolean) | undefined;
  readonly onReport?: ((report: SurfaceReport) => void) | undefined;
}

type Mount = (
  element: HTMLElement,
  client: EmbeddedSurfaceClient,
) => void | (() => void) | Promise<void | (() => void)>;

export function EmbeddedPluginSurface(props: EmbeddedPluginSurfaceProps) {
  const { exportName, loadModule, source, src, surface } = props;
  const container = useRef<HTMLDivElement>(null);
  const instances = useRef(props.instances);
  const callbacks = useRef(props);
  instances.current = props.instances;
  callbacks.current = props;
  useEffect(() => {
    const host = container.current;
    if (host === null) {
      return;
    }
    const element = document.createElement('div');
    element.dataset.pluginSurfaceRoot = surface.id;
    host.replaceChildren(element);
    let disposed = false;
    let unmount: (() => void) | undefined;
    let receiveTopic = (_push: SurfaceTopicPush): void => undefined;
    const topics = createSurfaceTopicBridge({
      pluginId: surface.pluginId,
      topics: surface.topics,
      source: () => source,
      post: (push) => receiveTopic(push),
    });
    const channel: SurfaceChannel = {
      topics,
      ...(callbacks.current.onReport === undefined ? {} : { report: callbacks.current.onReport }),
      ...(callbacks.current.onDismiss === undefined
        ? {}
        : { dismiss: callbacks.current.onDismiss }),
    };
    const handle = createEmbeddedSurfaceClient({
      topics,
      perform: (capability, input) =>
        callbacks.current.perform({ capability, input: { ...input } }, channel),
    });
    receiveTopic = handle.receiveTopic;
    if (instances.current !== undefined) {
      handle.pushInstances(instances.current);
    }
    void loadModule(src)
      .then(async (module) => {
        if (module.__toposSurfaceCss !== undefined) {
          const style = document.createElement('style');
          style.textContent = module.__toposSurfaceCss;
          host.prepend(style);
        }
        const mount = module[exportName];
        if (typeof mount !== 'function') {
          throw new Error('插件界面模块缺少声明的挂载入口。');
        }
        const result = await (mount as Mount)(element, handle.client);
        if (disposed) {
          result?.();
          return;
        }
        unmount = typeof result === 'function' ? result : undefined;
        callbacks.current.onReady();
      })
      .catch(() => {
        if (!disposed) {
          callbacks.current.onFailure();
        }
      });
    return () => {
      disposed = true;
      unmount?.();
      handle.client.close();
      host.replaceChildren();
    };
  }, [exportName, loadModule, source, src, surface]);

  return <div ref={container} className={styles.embedded} data-plugin-surface={surface.id} />;
}
