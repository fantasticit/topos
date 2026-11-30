import { useTaskRuntime } from '@/features/conversation/index.js';
import { useState } from 'react';
import type { SurfaceReport } from '@topos/plugin-contract';

import { digestOf } from '@/app/routing/surface-identity.js';
import { useLatched } from '@/shared/lib/use-latched.js';
import { PluginSurfaceHost, type AppearancePlatformPort } from '@/app/routing/PluginSurfaceHost.js';
import {
  activeCatalogSurfaces,
  type PluginCatalogRow,
} from '@/features/capabilities/data/index.js';

import { useAddonVisible, useComposerPort } from './plugin-composer-port.js';
import styles from './plugin-composer-addons.module.css';

interface ComposerAddonBridge {
  readonly previewOrigin?: string | undefined;
  call(method: string, params?: Record<string, unknown>): Promise<unknown>;
}

interface ComposerConversation {
  readonly sessionId: string;
  readonly title: string;
  readonly pulse: number;
  readonly phase: string;
}

type ComposerPlacement = 'above' | 'top' | 'bottom' | 'header';

/** 一块 inline 扩展：交给它所属插件时才画；读草稿与写附注的口子按这块的插件绑好。 */
function ComposerAddon(props: {
  readonly appearance?: AppearancePlatformPort | undefined;
  readonly bridge: ComposerAddonBridge | undefined;
  readonly conversation?: ComposerConversation | undefined;
  readonly placement: ComposerPlacement;
  readonly workspace?: Readonly<{ id: string; name: string }> | undefined;
  readonly surface: ReturnType<typeof activeCatalogSurfaces>[number];
}) {
  const visible = useAddonVisible(props.surface);
  const composer = useComposerPort(props.surface.pluginId);
  const [height, setHeight] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const band = props.placement !== 'above';
  // 不满足显示条件时隐藏而不卸载（B 类常驻）：条件来回切换不再重新加载界面。
  return (
    <section
      className={band ? styles.band : styles.addon}
      data-plugin-composer-addon={props.surface.id}
      data-composer-placement={props.placement}
      hidden={!visible}
      inert={!visible}
      {...(band ? { style: { height: failed ? 'auto' : `${String(height ?? 64)}px` } } : {})}
    >
      <PluginSurfaceHost
        active
        visible={visible}
        appearance={props.appearance}
        bridge={props.bridge}
        composer={composer}
        workspace={props.workspace}
        {...(band ? { onFailure: () => setFailed(true) } : {})}
        {...(band
          ? {
              onReport: (report: SurfaceReport) => {
                if (report.height !== undefined) {
                  setFailed(false);
                  setHeight(report.height);
                }
              },
            }
          : {})}
        {...(props.conversation === undefined ? {} : { conversation: props.conversation })}
        surface={props.surface}
      />
    </section>
  );
}

/**
 * 按插件目录装配输入区扩展；应用不识别插件标识，也不持有插件状态。`placement` 选画哪一处：输入框
 * 上方（缺省）、框内顶部或框内底部（design §23.15 v2 修订·偏差 2）。
 */
export function PluginComposerAddons(props: {
  readonly appearance?: AppearancePlatformPort | undefined;
  readonly bridge?: ComposerAddonBridge | undefined;
  readonly catalog: readonly PluginCatalogRow[];
  readonly conversation?: ComposerConversation | undefined;
  readonly placement?: ComposerPlacement | undefined;
  readonly workspace?: Readonly<{ id: string; name: string }> | undefined;
}) {
  const placement = props.placement ?? 'above';
  // 首次连上之前不画；之后断连时照常渲染，由承载器冻结（断连状态），不卸载。
  const connectedOnce = useLatched(props.bridge !== undefined);
  if (!connectedOnce || (placement === 'header' && props.conversation === undefined)) {
    return null;
  }
  // 浮层布局的那几块画在工具条上（`PluginComposerToolbar`），不在这一行里。
  const surfaces = activeCatalogSurfaces(props.catalog, 'composer-addon').filter(
    (surface) =>
      surface.layout !== 'popover' && (surface.composerPlacement ?? 'above') === placement,
  );
  if (surfaces.length === 0) {
    return null;
  }
  return (
    <div
      className={placement === 'above' ? styles.addons : styles.bands}
      data-plugin-composer-addons="true"
      data-composer-placement={placement}
    >
      {surfaces.map((surface) => (
        <ComposerAddon
          key={`${surface.pluginId}:${surface.id}:${digestOf(props.catalog, surface.pluginId)}`}
          appearance={props.appearance}
          bridge={props.bridge}
          {...(props.conversation === undefined ? {} : { conversation: props.conversation })}
          workspace={props.workspace}
          placement={placement}
          surface={surface}
        />
      ))}
    </div>
  );
}

/** 根组合只传会话事实；对象形态与缺席分支由通用插件界面模块收口。 */
export function pluginComposerAddonsOf(
  appearance: AppearancePlatformPort,
  bridge: ComposerAddonBridge | undefined,
  catalog: readonly PluginCatalogRow[],
  current:
    | { readonly sessionId: string; readonly title?: string | undefined; readonly phase: string }
    | undefined,
  pulse: number,
  placement: ComposerPlacement = 'above',
  workspace?: Readonly<{ id: string; name: string }>,
) {
  return (
    <PluginComposerAddons
      placement={placement}
      workspace={workspace}
      appearance={appearance}
      {...(bridge === undefined ? {} : { bridge })}
      catalog={catalog}
      {...(current === undefined
        ? {}
        : {
            conversation: {
              sessionId: current.sessionId,
              title: current.title ?? '',
              pulse,
              phase: current.phase,
            },
          })}
    />
  );
}

/** 框内顶部与框内底部那两处（与 `pluginComposerAddonsOf` 同形，组合根一行展开）。 */
export function composerBandsOf(...args: Parameters<typeof pluginComposerAddonsOf>) {
  const [appearance, bridge, catalog, current, pulse] = args;
  return {
    addonsTop: pluginComposerAddonsOf(appearance, bridge, catalog, current, pulse, 'top'),
    addonsBottom: pluginComposerAddonsOf(appearance, bridge, catalog, current, pulse, 'bottom'),
  };
}

/** 框外扩展与对话状态条共享输入坞上方的位置，不进入顶栏菜单。 */
function OutsideBands({ args }: { args: Parameters<typeof pluginComposerAddonsOf> }) {
  const [appearance, bridge, catalog, current, pulse] = args;
  const runtime = useTaskRuntime();
  const workspace = runtime.workspaces.find((one) => one.id === runtime.workspaceId);
  return (
    <>
      {pluginComposerAddonsOf(appearance, bridge, catalog, current, pulse)}
      {pluginComposerAddonsOf(appearance, bridge, catalog, current, pulse, 'header', workspace)}
    </>
  );
}
export function composerOutsideBandsOf(...args: Parameters<typeof pluginComposerAddonsOf>) {
  return <OutsideBands args={args} />;
}
