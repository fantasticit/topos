import { useMemo } from 'react';
import type { SummonRef } from '@topos/core/protocol';
import type { UiServicesFactory } from '@topos/ui-extension';
import { ConnectorsPane } from '@/AppPanes.js';
import { createUiMarkdown } from '@/ui-markdown.js';

export interface CatalogFixturePort {
  readonly experts: readonly unknown[];
  readonly teams: readonly unknown[];
  readonly summoned: SummonRef | null;
  readonly onOpen: () => void;
  readonly onSummon: (ref: SummonRef) => void;
  readonly onClear: () => void;
}

/** 只替代宿主端口：界面仍走实际插件注册、实际mount和实际控制器。 */
export function CatalogFixture(props: {
  summon?: CatalogFixturePort;
  onRemoveSummon?: (ref: SummonRef) => Promise<boolean>;
  onSummonTask?: (ref: SummonRef, prompt: string) => void;
}) {
  const { summon, onRemoveSummon, onSummonTask } = props;
  const services = useMemo<UiServicesFactory>(() => {
    let selected: SummonRef | undefined;
    let prompt: string | undefined;
    const factory: UiServicesFactory = (owner) => ({
      control: {
        async call(method, params) {
          if (method === `${owner}.list`) {
            summon?.onOpen();
            return { experts: summon?.experts ?? [], teams: summon?.teams ?? [] };
          }
          if (method === `${owner}.current`) {
            return { summoned: summon?.summoned };
          }
          if (method === `${owner}.remove`) {
            return onRemoveSummon?.({
              kind: params?.kind as SummonRef['kind'],
              id: String(params?.id),
            });
          }
          if (method === `${owner}.select`) {
            selected = { kind: params?.kind as SummonRef['kind'], id: String(params?.id) };
            summon?.onSummon(selected);
            if (prompt !== undefined) {
              onSummonTask?.(selected, prompt);
            }
          }
          return {};
        },
      },
      ...(onSummonTask === undefined
        ? {}
        : {
            sessions: { ensure: async () => ({ workspaceId: 'w', sessionId: 's' }) },
            navigation: {
              openRoute: () => undefined,
              openSettings: () => undefined,
              compose({ text }) {
                prompt = text;
              },
            },
          }),
      markdown: createUiMarkdown(factory),
    });
    return factory;
  }, [summon, onRemoveSummon, onSummonTask]);
  return <ConnectorsPane defaultTab="plugins" workspaceId="w" uiServices={services} />;
}
