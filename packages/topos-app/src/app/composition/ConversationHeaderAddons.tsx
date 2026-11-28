import { createPortal } from 'react-dom';
import { Popover, Tooltip } from 'antd';
import { Button } from '@topos/ui/controls.js';
import type { WorkbarOverlayAction } from '@/app/shell/AppWorkbar.js';
import { PluginSurfaceIcon } from '@/shared/ui/PluginSurfaceIcon.js';
import { Ellipsis } from 'lucide-react';
import { useConversationHeader } from '@/features/conversation/index.js';
import { ConversationToolMenu } from './ConversationToolMenu.js';
import type { ComponentProps } from 'react';
import { activeCatalogSurfaces } from '@/features/capabilities/data/index.js';
import { PluginComposerAddons } from './PluginComposerAddons.js';
import styles from './conversation-tool-menu.module.css';

export function ConversationHeaderAddons({
  context,
  actions,
  layout,
}: {
  readonly layout: { error: string; actions: readonly WorkbarOverlayAction[] };
  readonly actions: ComponentProps<typeof ConversationToolMenu>['actions'];
  readonly context: {
    readonly sessionId: string | null;
    readonly workspace?: ComponentProps<typeof PluginComposerAddons>['workspace'];
    readonly overlays?:
      | {
          readonly catalog?: ComponentProps<typeof PluginComposerAddons>['catalog'] | undefined;
          readonly appearance?: ComponentProps<typeof PluginComposerAddons>['appearance'];
          readonly bridge?: ComponentProps<typeof PluginComposerAddons>['bridge'];
        }
      | undefined;
    readonly current: { preview?: string | undefined; phase?: string | undefined } | undefined;
    readonly transcript: { lastSeq: number };
  };
}) {
  const header = useConversationHeader();
  const { compact } = header;
  const { error, actions: layoutActions } = layout;
  const hasHeaderAddons = activeCatalogSurfaces(
    context.overlays?.catalog ?? [],
    'composer-addon',
  ).some((surface) => surface.composerPlacement === 'header');
  const addons =
    context.sessionId === null || !hasHeaderAddons ? null : (
      <PluginComposerAddons
        placement="header"
        workspace={context.workspace}
        catalog={context.overlays?.catalog ?? []}
        appearance={context.overlays?.appearance}
        bridge={context.overlays?.bridge}
        conversation={{
          sessionId: context.sessionId,
          title: context.current?.preview ?? '',
          pulse: context.transcript.lastSeq,
          phase: context.current?.phase ?? '',
        }}
      />
    );
  const primary = actions.filter((action) => action.conversationMenu !== undefined);
  const tools = (
    <ConversationToolMenu
      actions={
        primary.length === 1
          ? primary
          : primary.filter((action) => action.conversationMenu !== 'more')
      }
    />
  );
  const secondary = actions.filter(
    (action) =>
      action.conversationMenu === undefined ||
      (primary.length > 1 && action.conversationMenu === 'more'),
  );
  const more = (
    <div className={styles.menu}>
      {compact && error ? <p role="alert">{error}</p> : null}
      <ConversationToolMenu actions={secondary} inline />
      <div ref={header.attachMenu} />
      {addons}
      {compact
        ? layoutActions.map((action) => (
            <Button
              key={action.id}
              type="text"
              disabled={action.disabled ?? false}
              disabledReason={
                action.disabledReason ?? (error || '布局正在读取或保存，请稍后重试。')
              }
              icon={<PluginSurfaceIcon name={action.icon} size={16} />}
              onClick={action.onToggle}
            >
              {action.title}
            </Button>
          ))
        : null}
    </div>
  );
  const content = (
    <>
      {!compact && error ? <p role="alert">{error}</p> : null}
      {tools}
      {context.sessionId !== null ? (
        <Popover trigger="click" placement="bottomRight" content={more} forceRender>
          <Tooltip title="更多对话操作" trigger={['hover', 'focus']}>
            <Button type="text" aria-label="更多对话操作" icon={<Ellipsis size={18} />}>
              {compact ? null : '更多'}
            </Button>
          </Tooltip>
        </Popover>
      ) : null}
    </>
  );
  return header.target ? createPortal(content, header.target) : null;
}
