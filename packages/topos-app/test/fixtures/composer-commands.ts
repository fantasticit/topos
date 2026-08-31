import type { ComposerCommandChoice } from '@/ui-composer-commands.js';
import { appUiExtensions } from '@/ui-extensions.js';
export const commandOwner = 'fixture-command';
export function commandChoice(id: string, title = id, summary = ''): ComposerCommandChoice {
  return {
    id,
    title,
    summary,
    source: {
      owner: commandOwner,
      slot: 'composer.plus',
      id: `${commandOwner}:picker`,
      label: '扩展',
      scope: 'session-maybe',
      mount: () => undefined,
    },
    command: { id, label: title, execute: () => undefined },
  };
}
export function registerCommands(
  items: readonly { id: string; kind?: string; summary?: string }[],
): void {
  appUiExtensions.register(commandOwner, 'composer.plus', {
    id: `${commandOwner}:picker`,
    label: '扩展',
    scope: 'session-maybe',
    mount: () => undefined,
    commands: async () =>
      items.map((item) => ({
        id: item.id,
        label: item.id,
        description: item.summary,
        execute(context) {
          context.services.navigation?.insertReference?.({
            kind: item.kind ?? 'custom',
            id: item.id,
            label: item.id,
          });
        },
      })),
  });
}
export function disposeCommands(): void {
  appUiExtensions.disposeOwner(commandOwner);
}
