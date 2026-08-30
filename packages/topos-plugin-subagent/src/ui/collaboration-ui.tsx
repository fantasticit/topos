import { useEffect, useRef } from 'react';
import { createUiAntdRoot as createUiReactRoot } from '@topos/ui-extension/antd';
import type { UiMount, UiOwnerRegistrar, UiServices, UiSidePanelState } from '@topos/ui-extension';
import { CollaborationLauncher, CollaborationPanel } from './CollaborationPanel.js';
import { PluginServicesProvider } from './PluginServices.js';
import { useCollaboration } from './use-collaboration.js';
import { owner } from './projection.js';

interface Input {
  sessionId?: string;
  today?: number;
  panel: UiSidePanelState;
}
function Surface(props: { input: Input; services: UiServices }) {
  const port = useCollaboration(props.services.control, props.input.sessionId ?? null);
  const launcher = useRef<HTMLButtonElement>(null);
  const panel = useRef(props.input.panel);
  panel.current = props.input.panel;
  const count = port?.participants.filter((item) => item.status === 'active').length ?? 0;
  useEffect(() => {
    panel.current.setAvailable(count > 0);
  }, [count]);
  const setVisible = port?.setVisible;
  useEffect(() => {
    setVisible?.(props.input.panel.isOpen);
    return () => setVisible?.(false);
  }, [setVisible, props.input.panel.isOpen]);
  const error = port?.error;
  useEffect(() => {
    if (error !== undefined) {
      props.services.feedback?.error(error);
    }
  }, [error, props.services.feedback]);
  if (port === undefined) {
    return null;
  }
  return (
    <PluginServicesProvider owner={owner} services={props.services}>
      {props.input.panel.isOpen ? (
        <CollaborationPanel
          port={port}
          today={props.input.today ?? Date.now()}
          onClose={() => panel.current.close()}
        />
      ) : (
        <CollaborationLauncher
          count={count}
          launcherRef={launcher}
          onOpen={() => panel.current.open()}
        />
      )}
    </PluginServicesProvider>
  );
}
const mount: UiMount = (container, initial, context) => {
  const root = createUiReactRoot(container, context.services.appearance);
  const update = (input: unknown): void =>
    root.render(<Surface input={input as Input} services={context.services} />);
  update(initial);
  return { update, dispose: () => root.unmount() };
};

export function registerCollaborationUi(registrar: UiOwnerRegistrar): void {
  registrar.register('transcript.aside', {
    id: `${owner}:collaboration`,
    region: 'sidepanel',
    scope: 'session',
    launcher: mount,
    mount,
  });
}
