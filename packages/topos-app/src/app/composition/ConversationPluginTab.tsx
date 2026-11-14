import { useState } from 'react';

import { PluginSurfaceHost } from '@/app/routing/PluginSurfaceHost.js';
import { digestOf } from '@/app/routing/surface-identity.js';
import type { PluginCatalogSurface } from '@/features/capabilities/data/index.js';

import type { InspectorSectionsInput } from './InspectorSections.js';

export function ConversationPluginTab(props: {
  readonly surface: PluginCatalogSurface;
  readonly sections: InspectorSectionsInput | undefined;
  readonly visible: boolean;
}) {
  const { surface, sections, visible } = props;
  const [opened, setOpened] = useState(visible);
  if (visible && !opened) {
    setOpened(true);
  }
  if (
    (!opened && !visible) ||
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
      visible={visible}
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
