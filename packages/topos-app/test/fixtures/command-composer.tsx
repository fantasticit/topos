import { useState } from 'react';
import { AppComposer } from '@/AppComposer.js';
import type { Mention } from '@/mention.js';
import type { SlashCommand } from '@/slash.js';
export function CommandComposer(props: {
  commands: readonly SlashCommand[];
  onSend(text: string): void;
}) {
  const [reference, setReference] = useState<Mention>();
  return (
    <AppComposer
      workspaceId="w1"
      sandboxMode="workspace-write"
      placement="launchpad"
      commands={props.commands}
      pendingReference={reference}
      uiServices={() => ({
        navigation: {
          insertReference: setReference,
          compose: () => undefined,
          openSettings: () => undefined,
          openRoute: () => undefined,
        },
      })}
      dispatch={(action) => {
        if (action.type === 'compose-reference') {
          setReference(action.reference);
        }
      }}
      onSend={(payload) => props.onSend(payload.text)}
    />
  );
}
