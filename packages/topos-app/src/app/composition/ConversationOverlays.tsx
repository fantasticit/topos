import { X } from '@topos/ui/icons.js';
import {
  createContext,
  useCallback,
  useContext,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';

import { surfaceIdentity, surfaceKey } from '@/app/routing/surface-identity.js';
import { PluginSurfaceHost, type AppearancePlatformPort } from '@/app/routing/PluginSurfaceHost.js';
import { useRetainedSurfaces } from '@/app/routing/surface-retention.js';
import {
  activeCatalogSurfaces,
  type PluginCatalogRow,
  type PluginCatalogSurface,
} from '@/features/capabilities/data/index.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { AppModal } from '@/shared/ui/AppOverlay.js';

import styles from './conversation-views.module.css';

interface OverlayConversation {
  readonly sessionId: string;
  readonly title: string;
  readonly pulse: number;
}

/**
 * 工作栏打开的会话观察面（conversation-overlay，A 类）：每个（界面 × 会话）一份，关闭后隐藏保留，
 * 切会话、离开对话页都不卸载，切回直接显示；插件停用或包摘要变化才卸载。不按数量、不按时间淘汰。
 * 只认目录声明，不认识任何插件。
 */
export function RetainedConversationOverlays(props: {
  readonly appearance?: AppearancePlatformPort | undefined;
  readonly bridge?: HostBridge | undefined;
  /** 当前会话下可开的那几个（工作栏按钮）。 */
  readonly surfaces: readonly PluginCatalogSurface[];
  /** 全目录：身份带包摘要；可用身份不受当前会话是否固定的影响。 */
  readonly catalog?: readonly PluginCatalogRow[] | undefined;
  readonly conversation: OverlayConversation | undefined;
  /** 当前会话所在的工作区：会话或工作区被删除时，保留着的弹窗随之释放。 */
  readonly workspaceId?: string | undefined;
  /** 此刻打开的那一个；只有停在对话页时才显示。 */
  readonly open: PluginCatalogSurface | undefined;
  readonly workspace?: Readonly<{ id: string; name: string }> | undefined;
  readonly onCompose?: ((text: string) => void) | undefined;
  readonly onOpenConversationById?: ((workspaceId: string, sessionId: string) => void) | undefined;
  readonly onClose: () => void;
}) {
  const catalog = props.catalog ?? [];
  const conversation = props.conversation;
  const candidates =
    conversation === undefined || conversation.sessionId === ''
      ? []
      : props.surfaces.map((surface) => {
          const identity = surfaceIdentity('conversation-overlay', surface, catalog);
          return {
            key: surfaceKey(identity, undefined, conversation.sessionId),
            identity,
            value: { surface, conversation, workspace: props.workspace },
            context: { workspaceId: props.workspaceId, sessionId: conversation.sessionId },
          };
        });
  const available = new Set(
    activeCatalogSurfaces(catalog, 'conversation-overlay').map((surface) =>
      surfaceIdentity('conversation-overlay', surface, catalog),
    ),
  );
  const activeKey = candidates.find(
    (candidate) =>
      candidate.value.surface.pluginId === props.open?.pluginId &&
      candidate.value.surface.id === props.open.id,
  )?.key;
  const retained = useRetainedSurfaces(
    activeKey,
    candidates,
    catalog.length === 0 ? undefined : available,
  );
  return retained.map((entry) => (
    <ConversationOverlayDialog
      key={entry.key}
      open={entry.visible}
      appearance={props.appearance}
      bridge={props.bridge}
      conversation={entry.value.conversation}
      workspace={entry.value.workspace}
      onCompose={props.onCompose}
      onOpenConversationById={props.onOpenConversationById}
      surface={entry.value.surface}
      onClose={props.onClose}
    />
  ));
}

/*
 * rc-dialog 关闭时冻结子树（`shouldUpdate: visible || forceRender`）：关闭期间的 `visible=false`、
 * 会话脉搏、换连接都传不进去。内容改由上下文递进去，上下文变化穿得过 memo（与设置弹窗同一做法）。
 */
const DialogBodyContext = createContext<ReactNode>(null);

function LiveDialogBody() {
  return useContext(DialogBodyContext);
}

/** 一个观察面弹窗：关闭不销毁，界面留在文档里。 */
export function ConversationOverlayDialog(props: {
  readonly open: boolean;
  readonly appearance?: AppearancePlatformPort | undefined;
  readonly bridge?: HostBridge | undefined;
  readonly conversation: OverlayConversation;
  readonly surface: PluginCatalogSurface;
  readonly workspace?: Readonly<{ id: string; name: string }> | undefined;
  readonly onCompose?: ((text: string) => void) | undefined;
  readonly onOpenConversationById?: ((workspaceId: string, sessionId: string) => void) | undefined;
  readonly onClose: () => void;
}) {
  const [reportedHeight, setReportedHeight] = useState<number>();
  const { onClose, open } = props;
  const reportHeight = useCallback((report: { readonly height?: number | undefined }) => {
    if (report.height !== undefined && Number.isFinite(report.height)) {
      setReportedHeight(Math.max(220, report.height));
    }
  }, []);
  const title = props.surface.title;
  const body = (
    <div className={styles.dialogBody} data-conversation-overlay-content="true">
      <PluginSurfaceHost
        active
        /* 工作栏弹窗带遮罩盖住工作栏：断连说明由界面自己这一处给出。 */
        coversWorkbar
        visible={open}
        appearance={props.appearance}
        bridge={props.bridge}
        conversation={props.conversation}
        workspace={props.workspace}
        onCompose={props.onCompose}
        onOpenConversationById={props.onOpenConversationById}
        onReport={reportHeight}
        onDismiss={() => {
          // 焦点在界面里按 Esc（界面自己的层没认领）：收起这一层，焦点由弹窗按惯例还给入口。
          if (!open) {
            return false;
          }
          onClose();
          return true;
        }}
        surface={props.surface}
      />
    </div>
  );
  return (
    <DialogBodyContext.Provider value={body}>
      <AppModal
        centered
        className={styles.dialog ?? ''}
        closable={{ 'aria-label': `关闭${title}`, closeIcon: <X size={18} /> }}
        /* 关闭不销毁：界面留在文档里，重开直接显示原状态（保留状态）。 */
        destroyOnHidden={false}
        footer={null}
        keyboard
        mask={{ closable: true }}
        onCancel={onClose}
        open={open}
        {...(reportedHeight !== undefined
          ? {
              style: {
                '--surface-dialog-height': `${Math.ceil(reportedHeight + 60)}px`,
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
        <LiveDialogBody />
      </AppModal>
    </DialogBodyContext.Provider>
  );
}
