import type { UiServicesFactory } from '@topos/ui-extension';

import { PluginMountPoint, useUiContributions } from './ui-extensions.js';

export function ComposerActions(props: {
  readonly workspaceId: string;
  readonly sessionId?: string | null | undefined;
  readonly placement: string;
  readonly seat?: 'toolbar' | 'selection' | undefined;
  readonly uiServices?: UiServicesFactory | undefined;
}) {
  const items = useUiContributions(
    'composer.action',
    props.sessionId == null ? 'session-maybe' : 'session',
  );
  return items
    .filter((item) => (item.placement ?? 'toolbar') === (props.seat ?? 'toolbar'))
    .map((item) => (
      <PluginMountPoint
        key={item.id}
        contribution={item}
        input={{
          workspaceId: props.workspaceId,
          sessionId: props.sessionId,
          placement: props.placement,
        }}
        {...(props.uiServices === undefined ? {} : { services: props.uiServices })}
      />
    ));
}
