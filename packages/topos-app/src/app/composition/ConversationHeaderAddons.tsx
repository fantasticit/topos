import { ConversationToolMenu } from './ConversationToolMenu.js';
import type { ComponentProps } from 'react';
import { PluginComposerAddons } from './PluginComposerAddons.js';
import type { ConversationWorkspace } from './ConversationWorkspace.js';

export function ConversationHeaderAddons({
  context,
  actions,
  error,
}: {
  readonly actions: ComponentProps<typeof ConversationToolMenu>['actions'];
  readonly error: string;
  readonly context: ComponentProps<typeof ConversationWorkspace>;
}) {
  return (
    <>
      {error ? <p role="alert">{error}</p> : null}
      <ConversationToolMenu actions={actions} />
      {context.sessionId === null ? null : (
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
      )}
    </>
  );
}
