import { X } from '@phosphor-icons/react';
import type { ReactNode } from 'react';

import { PluginSurfaceHost, type AppearancePlatformPort } from '@/app/routing/PluginSurfaceHost.js';
import type { PluginCatalogSurface } from '@/features/capabilities/data/plugin-catalog.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { AppModal } from '@/shared/ui/AppOverlay.js';

import styles from './conversation-views.module.css';

export function ConversationOverlays(props: {
  readonly appearance?: AppearancePlatformPort | undefined;
  readonly bridge?: HostBridge | undefined;
  readonly children: ReactNode;
  readonly conversation: {
    readonly sessionId: string;
    readonly title: string;
    readonly pulse: number;
  };
  readonly onClose: () => void;
  readonly surface?: PluginCatalogSurface | undefined;
}) {
  const active = props.surface !== undefined;
  const title = props.surface?.title ?? '';
  return (
    <>
      {props.children}
      <AppModal
        centered
        className={styles.dialog ?? ''}
        closable={{ 'aria-label': `关闭${title}`, closeIcon: <X size={18} /> }}
        destroyOnHidden
        footer={null}
        keyboard
        mask={{ closable: true }}
        onCancel={props.onClose}
        open={active}
        title={
          <span className={styles.dialogTitle}>
            <strong>{title}</strong>
            <span>{props.conversation.title}</span>
          </span>
        }
        width={1180}
      >
        <div className={styles.dialogBody} data-conversation-overlay-content="true">
          {props.surface === undefined ? null : (
            <PluginSurfaceHost
              active
              appearance={props.appearance}
              bridge={props.bridge}
              conversation={props.conversation}
              surface={props.surface}
            />
          )}
        </div>
      </AppModal>
    </>
  );
}
