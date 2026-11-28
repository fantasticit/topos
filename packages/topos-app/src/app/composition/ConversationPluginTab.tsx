import { useCallback } from 'react';
import type { SurfaceReport } from '@topos/plugin-contract';

import { PluginSurfaceHost } from '@/app/routing/PluginSurfaceHost.js';
import { digestOf } from '@/app/routing/surface-identity.js';
import type { PluginCatalogSurface } from '@/features/capabilities/data/index.js';

import type { InspectorSectionsInput } from './InspectorSections.js';

export function ConversationPluginTab(props: {
  readonly surface: PluginCatalogSurface;
  readonly sections: InspectorSectionsInput | undefined;
  readonly visible: boolean;
  readonly shown?: boolean | undefined;
  readonly onAvailability?: ((id: string, available: boolean) => void) | undefined;
}) {
  const { surface, sections } = props;
  const { onAvailability } = props;
  const id = `plugin:${surface.pluginId}:${surface.id}`;
  const onReport = useCallback(
    (report: SurfaceReport) => {
      if (report.active !== undefined) {
        onAvailability?.(id, report.active);
      }
    },
    [id, onAvailability],
  );
  const onFailure = useCallback(() => onAvailability?.(id, false), [id, onAvailability]);
  if (
    sections?.bridge === undefined ||
    sections.conversation === undefined ||
    sections.workspace === undefined
  ) {
    return null;
  }
  const digest = digestOf(sections.catalog ?? [], surface.pluginId);
  return (
    <PluginSurfaceHost
      key={JSON.stringify([sections.workspace?.id, sections.conversation?.sessionId, digest])}
      active
      onReport={onReport}
      onFailure={onFailure}
      visible={props.shown !== false}
      surface={surface}
      bridge={sections.bridge}
      workspace={sections.workspace}
      conversation={sections.conversation}
      {...(sections.appearance === undefined ? {} : { appearance: sections.appearance })}
      {...(sections.navigation === undefined ? {} : { navigation: sections.navigation })}
      onOpenConversationById={sections.openConversation}
    />
  );
}
