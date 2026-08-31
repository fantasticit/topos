import { createUiAntdRoot as createRoot } from '@topos/ui-extension/antd';
import type {
  UiComposerCommand,
  UiMentionQuery,
  UiMountContext,
  UiMount,
} from '@topos/ui-extension';
import { PluginAvatar, PluginServicesProvider } from './PluginServices.js';
import { owner } from './projection.js';

function iconOf(agent: string): UiMount {
  return (container, _input, context) => {
    const root = createRoot(container, context.services.appearance);
    root.render(
      <PluginServicesProvider services={context.services}>
        <PluginAvatar agent={agent} icon="bot" size={16} />
      </PluginServicesProvider>,
    );
    return { update: () => undefined, dispose: () => root.unmount() };
  };
}

function commandOf(raw: unknown): UiComposerCommand | undefined {
  const value = typeof raw === 'string' ? { name: raw } : raw;
  if (
    typeof value !== 'object' ||
    value === null ||
    !('name' in value) ||
    typeof value.name !== 'string'
  ) {
    return undefined;
  }
  const id = value.name;
  const name =
    'displayName' in value && typeof value.displayName === 'string' && value.displayName !== ''
      ? value.displayName
      : id;
  const profession =
    'profession' in value && typeof value.profession === 'string' ? value.profession : '';
  const label = profession === '' || profession === name ? name : `${name} · ${profession}`;
  const description =
    'description' in value && typeof value.description === 'string' ? value.description : undefined;
  return {
    id,
    label,
    description,
    mountIcon: iconOf(id),
    execute(context) {
      context.services.navigation?.insertReference?.({ kind: 'expert', id, label });
    },
  };
}

/** 配置专家是引用；专家包才是会话选择，两种动作不得混用。 */
export async function expertCommands(
  input: UiMentionQuery,
  context: UiMountContext,
): Promise<readonly UiComposerCommand[]> {
  if (input.workspaceId === undefined || input.workspaceId === '') {
    return [];
  }
  const scope = { workspaceId: input.workspaceId };
  const raw = await context.services.control?.call(`${owner}.expert-list`, scope);
  const query = input.query.trim().toLowerCase();
  return (Array.isArray(raw) ? raw : []).flatMap((value: unknown) => {
    const command = commandOf(value);
    return command !== undefined &&
      [command.id, command.label, command.description ?? ''].some((text) =>
        text.toLowerCase().includes(query),
      )
      ? [command]
      : [];
  });
}
