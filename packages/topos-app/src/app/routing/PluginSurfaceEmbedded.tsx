import type { ReactNode } from 'react';
import type { SurfaceReport } from '@topos/plugin-contract';

import type { PluginCatalogSurface } from '@/features/capabilities/data/index.js';

import { EmbeddedPluginSurface, type EmbeddedSurfaceModule } from './EmbeddedPluginSurface.js';
import type { SurfaceChannel } from './plugin-surface-port.js';
import type { SurfaceTopicSource } from './plugin-surface-topics.js';

interface PluginSurfaceEmbeddedProps {
  readonly location?: import('./plugin-surface-host-types.js').SurfacePlatform['location'];
  readonly exportName?: string | undefined;
  readonly fallback: ReactNode;
  readonly instances?: readonly { readonly key: string; readonly payload: unknown }[] | undefined;
  readonly loadModule: (url: string) => Promise<EmbeddedSurfaceModule>;
  readonly onDismiss?: (() => boolean) | undefined;
  readonly onFailure: (error: unknown, stage: 'import' | 'mount') => void;
  readonly onReady: () => void;
  readonly onReport?: ((report: SurfaceReport) => void) | undefined;
  readonly perform: (
    request: { readonly capability: string; readonly input: Record<string, unknown> },
    channel: SurfaceChannel,
  ) => Promise<unknown>;
  readonly source: SurfaceTopicSource;
  readonly src: string | null;
  readonly surface: PluginCatalogSurface;
  readonly visible?: boolean | undefined;
  /** 浮层等驻留界面此刻是否真正展示，不改变后台装载与订阅。 */
  readonly presented?: boolean | undefined;
  readonly inert?: boolean | undefined;
}

/** 嵌入式执行形态的通用装载分支；不含任何具体插件知识。 */
export function PluginSurfaceEmbedded(props: PluginSurfaceEmbeddedProps) {
  return props.src === null || props.exportName === undefined ? (
    props.fallback
  ) : (
    <EmbeddedPluginSurface
      presented={props.presented}
      location={props.location}
      exportName={props.exportName}
      instances={props.instances}
      loadModule={props.loadModule}
      onDismiss={props.onDismiss}
      onFailure={props.onFailure}
      onReady={props.onReady}
      onReport={props.onReport}
      perform={props.perform}
      source={props.source}
      src={props.src}
      surface={props.surface}
      visible={props.visible !== false}
      inert={props.inert === true}
    />
  );
}
