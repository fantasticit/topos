import { useEffect, useLayoutEffect, useRef } from 'react';
import type { SurfaceReport, SurfaceTopicPush } from '@topos/plugin-contract';

import type { PluginCatalogSurface } from '@/features/capabilities/data/index.js';

import {
  createEmbeddedSurfaceClient,
  type EmbeddedSurfaceClient,
} from './plugin-surface-embedded-client.js';
import type { SurfaceChannel } from './plugin-surface-port.js';
import { SurfaceNotVisibleError } from './plugin-surface-activity.js';
import {
  createSurfaceTopicBridge,
  type SurfaceTopicBridge,
  type SurfaceTopicSource,
} from './plugin-surface-topics.js';
import styles from './plugin-surface-host.module.css';

import type { EmbeddedSurfaceModule } from './embedded-surface-module.js';
export type { EmbeddedSurfaceModule } from './embedded-surface-module.js';

interface EmbeddedPluginSurfaceProps {
  readonly location?: import('./plugin-surface-host-types.js').SurfacePlatform['location'];
  readonly exportName: string;
  readonly instances?: readonly { readonly key: string; readonly payload: unknown }[] | undefined;
  readonly loadModule: (url: string) => Promise<EmbeddedSurfaceModule>;
  readonly onFailure: (error: unknown, stage: 'import' | 'mount') => void;
  readonly onReady: () => void;
  readonly perform: (
    request: { readonly capability: string; readonly input: Record<string, unknown> },
    channel: SurfaceChannel,
  ) => Promise<unknown>;
  readonly source: SurfaceTopicSource;
  readonly src: string;
  readonly surface: PluginCatalogSurface;
  readonly visible?: boolean | undefined;
  /** 浮层等驻留界面此刻是否真正展示，不改变后台装载与订阅。 */
  readonly presented?: boolean | undefined;
  /** 断连冻结：内容留在原位、不可交互。 */
  readonly inert?: boolean | undefined;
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
  const topicBridge = useRef<SurfaceTopicBridge | undefined>(undefined);
  const resumeMount = useRef<(() => void) | undefined>(undefined);
  const currentSurface = useRef(surface);
  const notifyPresentation = useRef<((visible: boolean) => void) | undefined>(undefined);
  useLayoutEffect(() => {
    notifyPresentation.current?.(props.presented !== false);
  }, [props.presented]);
  const instances = useRef(props.instances);
  const callbacks = useRef(props);
  currentSurface.current = surface;
  instances.current = props.instances;
  callbacks.current = props;
  useLayoutEffect(() => {
    if (props.visible !== false) {
      topicBridge.current?.resume();
      resumeMount.current?.();
      resumeMount.current = undefined;
    } else {
      topicBridge.current?.suspend();
    }
  }, [props.visible]);
  useEffect(() => {
    const host = container.current;
    if (host === null) {
      return;
    }
    let element = document.createElement('div');
    element.dataset.pluginSurfaceRoot = currentSurface.current.id;
    host.replaceChildren(element);
    let disposed = false;
    let unmount: (() => void) | undefined;
    let finishDisposed!: () => void;
    const disposedSignal = new Promise<void>((resolve) => {
      finishDisposed = resolve;
    });
    const pending = new Set<Promise<unknown>>();
    let cancelledBeforeReady = false;
    const replaceElement = () => {
      const replacement = document.createElement('div');
      replacement.dataset.pluginSurfaceRoot = currentSurface.current.id;
      element.replaceWith(replacement);
      element = replacement;
    };
    let receiveTopic = (_push: SurfaceTopicPush): void => undefined;
    const topics = createSurfaceTopicBridge({
      pluginId: currentSurface.current.pluginId,
      topics: () => currentSurface.current.topics,
      source: () => source,
      post: (push) => receiveTopic(push),
    });
    topicBridge.current = topics;
    if (callbacks.current.visible === false) {
      topics.suspend();
    }
    const channel: SurfaceChannel = {
      topics,
      ...(callbacks.current.onReport === undefined ? {} : { report: callbacks.current.onReport }),
      ...(callbacks.current.onDismiss === undefined
        ? {}
        : { dismiss: callbacks.current.onDismiss }),
    };
    const handle = createEmbeddedSurfaceClient({
      location: callbacks.current.location,
      topics,
      perform: (capability, input) => {
        const request = callbacks.current.perform({ capability, input: { ...input } }, channel);
        pending.add(request);
        void request.catch((error: unknown) => {
          if (error instanceof SurfaceNotVisibleError) {
            cancelledBeforeReady = true;
          }
        });
        void request.then(
          () => pending.delete(request),
          () => pending.delete(request),
        );
        return request;
      },
    });
    notifyPresentation.current = handle.pushVisibility;
    handle.pushVisibility(callbacks.current.presented !== false);
    receiveTopic = handle.receiveTopic;
    if (instances.current !== undefined) {
      handle.pushInstances(instances.current);
    }
    let stage: 'import' | 'mount' = 'import';
    void loadModule(src)
      .then(async (module) => {
        stage = 'mount';
        if (disposed) {
          return;
        }
        if (module.__toposSurfaceCss !== undefined) {
          const style = document.createElement('style');
          style.textContent = module.__toposSurfaceCss;
          host.prepend(style);
        }
        const mount = module[exportName];
        if (typeof mount !== 'function') {
          throw new Error('插件界面模块缺少声明的挂载入口。');
        }
        const mountVisible = async (): Promise<void | (() => void)> => {
          if (callbacks.current.visible === false) {
            await Promise.race([
              new Promise<void>((resolve) => {
                resumeMount.current = resolve;
              }),
              disposedSignal,
            ]);
          }
          if (disposed) {
            return;
          }
          try {
            return await (mount as Mount)(element, handle.client);
          } catch (error) {
            if (
              disposed ||
              currentSurface.current.slot !== 'route' ||
              !(error instanceof SurfaceNotVisibleError)
            ) {
              throw error;
            }
            cancelledBeforeReady = false;
            replaceElement();
            return mountVisible();
          }
        };
        const mountReady = async (): Promise<void> => {
          const result = await mountVisible();
          if (disposed) {
            result?.();
            return;
          }
          unmount = typeof result === 'function' ? result : undefined;
          await waitForInitialRequests(pending, disposedSignal);
          if (disposed) {
            return;
          }
          if (cancelledBeforeReady) {
            unmount?.();
            unmount = undefined;
            cancelledBeforeReady = false;
            replaceElement();
            return mountReady();
          }
          callbacks.current.onReady();
        };
        await mountReady();
      })
      .catch((error: unknown) => {
        if (!disposed) {
          callbacks.current.onFailure(error, stage);
        }
      });
    return () => {
      disposed = true;
      notifyPresentation.current = undefined;
      resumeMount.current = undefined;
      topicBridge.current = undefined;
      finishDisposed();
      unmount?.();
      handle.client.close();
      host.replaceChildren();
    };
  }, [exportName, loadModule, source, src, surface.id, surface.pluginId]);
  useEffect(() => topicBridge.current?.refresh());

  return (
    <div
      ref={container}
      className={styles.embedded}
      data-plugin-surface={surface.id}
      inert={props.inert === true}
    />
  );
}

async function waitForInitialRequests(
  pending: ReadonlySet<Promise<unknown>>,
  disposed: Promise<void>,
): Promise<void> {
  // 首帧让插件的 React effect 发起读取；每轮结算后再给渲染一次提交机会。
  await nextFrame();
  for (;;) {
    await nextFrame();
    if (pending.size === 0) {
      return;
    }
    const wasDisposed = await Promise.race([
      Promise.allSettled([...pending]).then(() => false),
      disposed.then(() => true),
    ]);
    if (wasDisposed) {
      return;
    }
  }
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => resolve());
    } else {
      queueMicrotask(resolve);
    }
  });
}
