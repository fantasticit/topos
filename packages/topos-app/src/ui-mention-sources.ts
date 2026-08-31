import { useEffect, useState } from 'react';
import type {
  UiContribution,
  UiMentionItem,
  UiMentionQuery,
  UiServicesFactory,
} from '@topos/ui-extension';

import { useUiContributions } from './ui-extensions.js';

export interface MentionChoice extends UiMentionItem {
  readonly kind: string;
  readonly owner: string;
}

/** @ 只查询文件；其他引用类型仍用于 / 插入、历史消息解析与打开。 */
export async function queryMentionSources(
  sources: readonly UiContribution<'mention.source'>[],
  input: UiMentionQuery,
  services?: UiServicesFactory,
): Promise<readonly MentionChoice[]> {
  const groups = await Promise.all(
    sources.map(async (source) => {
      if (source.key !== 'file' || source.query === undefined) {
        return [];
      }
      try {
        const items = await source.query(input, {
          owner: source.owner,
          services: services?.(source.owner) ?? {},
        });
        return items
          .filter(
            (item) =>
              typeof item.id === 'string' && item.id !== '' && typeof item.label === 'string',
          )
          .map((item) => ({ ...item, kind: source.key, owner: source.owner }));
      } catch {
        return [];
      }
    }),
  );
  return groups.flat();
}

export function useMentionChoices(
  query: string | undefined,
  workspaceId: string | undefined,
  sessionId: string | null | undefined,
  services?: UiServicesFactory,
): readonly MentionChoice[] {
  const sources = useUiContributions('mention.source');
  const [items, setItems] = useState<readonly MentionChoice[]>([]);
  useEffect(() => {
    let cancelled = false;
    setItems([]);
    if (query !== undefined) {
      void queryMentionSources(
        sources,
        { query, workspaceId, sessionId: sessionId ?? undefined },
        services,
      ).then((next) => {
        if (!cancelled) {
          setItems(next);
        }
      });
    }
    return () => {
      cancelled = true;
    };
  }, [query, workspaceId, sessionId, services, sources]);
  return items;
}
