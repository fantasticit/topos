import { createPortal } from 'react-dom';
import { Button, Popover } from 'antd';
import { Ellipsis } from 'lucide-react';
import { useConversationHeader } from '@/features/conversation/index.js';
import { ConversationToolMenu } from './ConversationToolMenu.js';
import type { ComponentProps } from 'react';
import { activeCatalogSurfaces } from '@/features/capabilities/data/index.js';
import { PluginComposerAddons } from './PluginComposerAddons.js';

export function ConversationHeaderAddons({
  context,
  actions,
  error,
}: {
  readonly actions: ComponentProps<typeof ConversationToolMenu>['actions'];
  readonly error: string;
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
  const hasHeaderAddons = activeCatalogSurfaces(
    context.overlays?.catalog ?? [],
    'composer-addon',
  ).some((surface) => surface.composerPlacement === 'header');
  const content = (
    <>
      {error ? <p role="alert">{error}</p> : null}
      <ConversationToolMenu actions={actions} />
      {context.sessionId === null || !hasHeaderAddons ? null : (
        <Popover
          trigger="click"
          placement="bottomRight"
          content={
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
          }
        >
          <Button type="text" aria-label="更多对话操作" icon={<Ellipsis size={18} />} />
        </Popover>
      )}
    </>
  );
  return header.target ? createPortal(content, header.target) : null;
}
