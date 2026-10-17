import { X } from '@phosphor-icons/react';
import { useCallback, useState, type CSSProperties, type ReactNode } from 'react';

import { PluginSurfaceHost, type AppearancePlatformPort } from '@/app/routing/PluginSurfaceHost.js';
import type { PluginCatalogSurface } from '@/features/capabilities/data/index.js';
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
  const [reported, setReported] = useState<{ key: string; height: number }>();
  const active = props.surface !== undefined;
  const title = props.surface?.title ?? '';
  const trajectory = props.surface?.pluginId === '@topos/plugin-trajectory';
  const surfaceKey = `${props.surface?.pluginId ?? ''}:${props.surface?.id ?? ''}:${props.conversation.sessionId}`;
  const reportedHeight = reported?.key === surfaceKey ? reported.height : undefined;
  const reportTrajectory = useCallback(
    (report: { readonly height?: number | undefined }) => {
      if (report.height !== undefined && Number.isFinite(report.height)) {
        setReported({ key: surfaceKey, height: Math.max(220, report.height) });
      }
    },
    [surfaceKey],
  );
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
        {...(trajectory && reportedHeight !== undefined
          ? {
              style: {
                '--trajectory-dialog-height': `${Math.ceil(reportedHeight + 60)}px`,
              } as CSSProperties,
            }
          : {})}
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
              onReport={trajectory ? reportTrajectory : undefined}
              onDismiss={() => {
                // 焦点在界面里按 Esc（界面自己的层没认领）：收起这一层，焦点由弹窗按惯例还给入口。
                props.onClose();
                return true;
              }}
              surface={props.surface}
            />
          )}
        </div>
      </AppModal>
    </>
  );
}
