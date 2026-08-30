import { useEffect, useState } from 'react';
import type {
  UiComposerCommand,
  UiContribution,
  UiMentionQuery,
  UiServicesFactory,
} from '@topos/ui-extension';
import { appUiExtensions, useUiContributions } from './ui-extensions.js';

export interface ComposerCommandChoice {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly source: UiContribution<'composer.plus'>;
  readonly command: UiComposerCommand;
}

function commandsOf(value: readonly UiComposerCommand[]): readonly UiComposerCommand[] {
  const ids = new Set<string>();
  if (!Array.isArray(value)) {
    throw new Error('插件命令列表格式无效。');
  }
  for (const item of value) {
    if (
      item === null ||
      typeof item !== 'object' ||
      typeof item.id !== 'string' ||
      item.id === '' ||
      typeof item.label !== 'string' ||
      typeof item.execute !== 'function' ||
      ids.has(item.id)
    ) {
      throw new Error('插件命令缺少必要字段或存在重复标识。');
    }
    ids.add(item.id);
  }
  return value;
}

export async function queryComposerCommands(
  sources: readonly UiContribution<'composer.plus'>[],
  input: UiMentionQuery,
  services?: UiServicesFactory,
): Promise<readonly ComposerCommandChoice[]> {
  const groups = await Promise.all(
    sources.map(async (source) => {
      if (source.commands === undefined) {
        return [];
      }
      const context = { owner: source.owner, services: services?.(source.owner) ?? {} };
      try {
        return commandsOf(await source.commands(input, context)).map((command) => ({
          id: JSON.stringify([source.owner, source.id, command.id]),
          title: command.label,
          summary: typeof command.description === 'string' ? command.description : '',
          source,
          command,
        }));
      } catch (error) {
        try {
          context.services.feedback?.error(error instanceof Error ? error.message : String(error));
        } catch {
          /* 故障观察者不阻断其他贡献。 */
        }
        return [];
      }
    }),
  );
  return groups.flat();
}

export async function executeComposerCommand(
  choice: ComposerCommandChoice,
  services?: UiServicesFactory,
): Promise<void> {
  if (!appUiExtensions.list('composer.plus').includes(choice.source)) {
    throw new Error('该插件入口已停用或更新。请重新打开菜单后重试。');
  }
  await choice.command.execute({
    owner: choice.source.owner,
    services: services?.(choice.source.owner) ?? {},
  });
}

export function useComposerCommandChoices(
  query: string | undefined,
  workspaceId: string | undefined,
  sessionId: string | null | undefined,
  services?: UiServicesFactory,
  refreshKey?: unknown,
): readonly ComposerCommandChoice[] {
  const sources = useUiContributions('composer.plus');
  const [loaded, setLoaded] = useState<{ key: string; items: readonly ComposerCommandChoice[] }>({
    key: '',
    items: [],
  });
  const key = `${workspaceId ?? ''}\u0000${sessionId ?? ''}`;
  useEffect(() => {
    let cancelled = false;
    if (query !== undefined) {
      void queryComposerCommands(
        sources,
        { query, workspaceId, sessionId: sessionId ?? undefined },
        services,
      ).then((next) => {
        if (!cancelled) {
          setLoaded({ key, items: next });
        }
      });
    }
    return () => {
      cancelled = true;
    };
  }, [sources, query, workspaceId, sessionId, services, refreshKey, key]);
  return query !== undefined && loaded.key === key ? loaded.items : [];
}
