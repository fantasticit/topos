import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { Alert } from 'antd';
import { createUiAntdRoot as createRoot } from '@topos/ui-extension/antd';
import type { SummonKind } from '@topos/core/protocol';
import type { UiMount, UiOwnerRegistrar, UiServices } from '@topos/ui-extension';
import { PluginAvatar, PluginServicesProvider } from './PluginServices.js';
import {
  cardAvatarOf,
  summonMatches,
  summonLinesOf,
  summonBlurbOf,
  type SummonCard,
} from './summon-catalog.js';
import { SummonCatalogPane } from './SummonCatalog.js';
import { SummonChip } from './SummonChip.js';
import { SummonPicker } from './SummonPicker.js';
import { createSummonController, type SummonController } from './summon-controller.js';

interface Scope {
  workspaceId?: string;
  sessionId?: string | null;
  query?: string;
  close?: () => void;
}
type Surface = 'catalog' | 'picker' | 'chip';

function commandIcon(owner: string, card: SummonCard): UiMount {
  return (container, _input, context) => {
    const root = createRoot(container, context.services.appearance);
    root.render(
      <PluginServicesProvider owner={owner} services={context.services}>
        <PluginAvatar
          avatar={cardAvatarOf(card)}
          agent={card.lead}
          icon={card.kind === 'team' ? 'users-round' : 'bot'}
          size={16}
        />
      </PluginServicesProvider>,
    );
    return { update: () => undefined, dispose: () => root.unmount() };
  };
}

function SummonSurface(props: {
  owner: string;
  kind: SummonKind;
  controller: SummonController;
  services: UiServices;
  input: Scope;
  surface: Surface;
}) {
  const { controller, services, input } = props;
  const snapshot = useSyncExternalStore(controller.subscribe, controller.snapshot);
  const [query, setQuery] = useState('');
  const perform = useCallback(
    (action: Promise<unknown>): void => {
      void action.catch((error: unknown) => services.feedback?.error(String(error)));
    },
    [services],
  );
  useEffect(() => {
    controller.setScope(input.workspaceId, input.sessionId);
    perform(controller.refreshCatalog());
    perform(controller.refreshCurrent());
    return services.configuration?.subscribe('session.assets', () =>
      perform(controller.refreshCurrent()),
    );
  }, [controller, services, input.workspaceId, input.sessionId, perform]);
  const select = (ref: { kind: SummonKind; id: string }): void => {
    perform(controller.select(ref).then(() => input.close?.()));
  };
  if (props.surface === 'catalog') {
    return (
      <>
        {snapshot.error === undefined ? null : <Alert type="error" title={snapshot.error} />}
        <SummonCatalogPane
          cards={snapshot.cards}
          query={input.query ?? ''}
          onSummon={
            services.sessions === undefined || services.navigation === undefined
              ? undefined
              : (ref, prompt) => perform(controller.select(ref, prompt))
          }
          onRemove={controller.remove}
        />
      </>
    );
  }
  if (props.surface === 'picker') {
    return (
      <SummonPicker
        cards={snapshot.cards}
        summoned={snapshot.summoned}
        query={query}
        onQuery={setQuery}
        onPick={select}
        onClear={() => perform(controller.clear())}
      />
    );
  }
  return (
    <SummonChip
      summon={{
        experts: props.kind === 'expert' ? snapshot.cards : [],
        teams: props.kind === 'team' ? snapshot.cards : [],
        summoned: snapshot.summoned,
        onOpen: () => perform(controller.refreshCurrent()),
        onSummon: select,
        onClear: () => perform(controller.clear()),
      }}
    />
  );
}

/** 一个插件的目录、菜单和选择芯片共享同一控制器，不借用 App 的私有状态。 */
export function createSummonUi(owner: string, kind: SummonKind) {
  return {
    register(registrar: UiOwnerRegistrar) {
      const controller = createSummonController(owner, kind, {});
      const mount =
        (surface: Surface): UiMount =>
        (container, initial, context) => {
          controller.setServices(context.services);
          const root = createRoot(container, context.services.appearance);
          const update = (input: unknown): void => {
            root.render(
              <PluginServicesProvider owner={owner} services={context.services}>
                <SummonSurface
                  owner={owner}
                  kind={kind}
                  controller={controller}
                  services={context.services}
                  input={(input ?? {}) as Scope}
                  surface={surface}
                />
              </PluginServicesProvider>,
            );
          };
          update(initial);
          return { update, dispose: () => root.unmount() };
        };
      const label = kind === 'expert' ? '专家' : '专家团';
      const icon = kind === 'expert' ? 'bot' : 'users-round';
      registrar.register('panes.tab', {
        id: `${owner}:catalog`,
        label,
        icon,
        mount: mount('catalog'),
      });
      registrar.register('composer.plus', {
        id: `${owner}:picker`,
        label,
        icon,
        scope: 'session-maybe',
        mount: mount('picker'),
        async commands(input, context) {
          controller.setServices(context.services);
          controller.setScope(input.workspaceId, input.sessionId);
          await controller.refreshCatalog();
          const query = input.query.toLowerCase();
          return controller
            .snapshot()
            .cards.filter((card) => summonMatches(card, query))
            .map((card) => ({
              id: card.id,
              label: [
                summonLinesOf(card).title,
                kind === 'expert' ? summonLinesOf(card).subtitle : '',
              ]
                .filter(Boolean)
                .join(' · '),
              description: summonBlurbOf(card) || undefined,
              mountIcon: commandIcon(owner, card),
              async execute(current) {
                controller.setServices(current.services);
                await controller.select({ kind, id: card.id });
              },
            }));
        },
      });
      registrar.register('composer.action', {
        id: `${owner}:selection`,
        label,
        placement: 'selection',
        mount: mount('chip'),
      });
      return () => controller.dispose();
    },
  };
}
