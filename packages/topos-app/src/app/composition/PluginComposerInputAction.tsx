import { createPortal } from 'react-dom';
import { useEffect, useState } from 'react';
import { useComposerToolbar } from '@/features/conversation/index.js';
import type { PluginCatalogSurface } from '@/features/capabilities/data/index.js';
import { PluginSurfaceHost, type AppearancePlatformPort } from '@/app/routing/PluginSurfaceHost.js';
import { useAddonVisible, useComposerPort } from './plugin-composer-port.js';
import styles from './plugin-composer-toolbar.module.css';

/** 输入动作自己绘制内容，平台只管理位置、独占临时区与作用域生命周期。 */
export function PluginComposerInputAction(props: {
  appearance?: AppearancePlatformPort | undefined;
  bridge:
    | {
        readonly previewOrigin?: string | undefined;
        call(method: string, params?: Record<string, unknown>): Promise<unknown>;
      }
    | undefined;
  conversation?: { sessionId: string; title: string; pulse: number; phase: string } | undefined;
  workspace?: Readonly<{ id: string; name: string }> | undefined;
  surface: PluginCatalogSurface;
}) {
  const toolbar = useComposerToolbar();
  const visible = useAddonVisible(props.surface);
  const composer = useComposerPort(props.surface.pluginId, true);
  const shown =
    visible && toolbar.available && (!toolbar.replacing || composer.ownsInput?.() === true);
  const current = JSON.stringify([props.workspace?.id, props.conversation?.sessionId]);
  const [scope, setScope] = useState(current);
  useEffect(() => {
    setScope(current);
  }, [current]);
  if (!toolbar.actionTarget) {
    return null;
  }
  return createPortal(
    <div
      className={styles.inputAction}
      hidden={!shown}
      data-composer-inline-action={props.surface.id}
    >
      <PluginSurfaceHost
        active
        visible={shown}
        presented={shown && scope === current}
        appearance={props.appearance}
        bridge={props.bridge}
        composer={composer}
        {...(props.conversation === undefined ? {} : { conversation: props.conversation })}
        {...(props.workspace === undefined ? {} : { workspace: props.workspace })}
        surface={props.surface}
        onFailure={() => {
          composer.presentInput?.(false);
        }}
        onDismiss={() => composer.presentInput?.(false) ?? false}
      />
    </div>,
    toolbar.actionTarget,
  );
}
