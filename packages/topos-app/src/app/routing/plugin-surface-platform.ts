import { surfaceLocationPort } from './surface-location-store.js';
import type { PluginSurfaceHostProps, SurfacePlatform } from './plugin-surface-host-types.js';

export function assembleSurfacePlatform(
  props: PluginSurfaceHostProps,
  ownRoutes: SurfacePlatform['navigation'],
  openPanel: SurfacePlatform['openPanel'],
  onAuthorizeProcesses: NonNullable<SurfacePlatform['onAuthorizeProcesses']>,
  folderPicker: SurfacePlatform['onPickFolder'],
): SurfacePlatform {
  return {
    location: surfaceLocationPort(
      `${props.surface.pluginId}:${props.surface.id}:${props.workspace?.id ?? ''}`,
    ),
    ...(props.navigation === undefined && ownRoutes !== undefined ? { navigation: ownRoutes } : {}),
    ...(openPanel === undefined ? {} : { openPanel }),
    onAuthorizeProcesses,
    ...surfaceContentPorts(props),
    ...(props.navigation === undefined ? {} : { navigation: props.navigation }),
    ...(props.onCompose === undefined ? {} : { onCompose: props.onCompose }),
    onPickFolder: props.onPickFolder ?? folderPicker,
    ...(props.onConversation === undefined ? {} : { onConversation: props.onConversation }),
    onCreateConversation: props.onCreateConversation,
    onOpenConversationById: props.onOpenConversationById,
    ...(props.onReveal === undefined ? {} : { onReveal: props.onReveal }),
    ...(props.onSaveKeepAwake === undefined ? {} : { onSaveKeepAwake: props.onSaveKeepAwake }),
    ...(props.onWorkspace === undefined ? {} : { onWorkspace: props.onWorkspace }),
    ...(props.summons === undefined ? {} : { summons: props.summons }),
    ...(props.workspace === undefined ? {} : { workspace: props.workspace }),
    ...(props.workspaces === undefined ? {} : { workspaces: props.workspaces }),
  };
}

function surfaceContentPorts(props: PluginSurfaceHostProps): Partial<SurfacePlatform> {
  return {
    ...(props.composer === undefined ? {} : { composer: props.composer }),
    ...(props.panelInput === undefined ? {} : { panelInput: props.panelInput }),
    ...(props.appearance === undefined ? {} : { appearance: props.appearance }),
    ...(props.assets === undefined ? {} : { assets: props.assets }),
    ...(props.conversation === undefined ? {} : { conversation: props.conversation }),
    ...(props.conversations === undefined ? {} : { conversations: props.conversations }),
    ...(props.keepAwake === undefined ? {} : { keepAwake: props.keepAwake }),
    ...(props.inputRequest === undefined ? {} : { inputRequest: props.inputRequest }),
    ...(props.models === undefined ? {} : { models: props.models }),
  };
}
