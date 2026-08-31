import { useMemo, useState } from 'react';
import { act, render, waitFor } from '@testing-library/react';
import type { SummonRef } from '@topos/core/protocol';
import type { UiServices, UiServicesFactory } from '@topos/ui-extension';
import type { SummonCard } from '@topos/plugin-subagent/ui';
import { AppComposer } from '@/AppComposer.js';
import { appUiModuleHost } from '@/ui-extensions.js';

export interface ComposerCatalogFixture {
  experts: readonly SummonCard[];
  teams: readonly SummonCard[];
  summoned: SummonRef | null;
  onOpen?: (() => void) | undefined;
  onSummon?: ((ref: SummonRef) => void) | undefined;
  onClear?: (() => void) | undefined;
}

function Fixture(props: { catalog: ComposerCatalogFixture; ready: Set<string> }) {
  const [reference, setReference] = useState<{ kind: string; id: string; label: string }>();
  const services = useMemo<UiServicesFactory>(() => {
    const service: UiServices = {
      control: {
        async call(method, params) {
          if (method.endsWith('.list')) {
            props.catalog.onOpen?.();
            return props.catalog;
          }
          if (method.endsWith('.expert-list')) {
            return [{ name: 'reviewer', description: '审阅' }];
          }
          if (method.endsWith('.current')) {
            props.ready.add(method);
            return { summoned: props.catalog.summoned };
          }
          if (method.endsWith('.select')) {
            props.catalog.onSummon?.({ kind: params?.kind, id: params?.id } as SummonRef);
          }
          if (method.endsWith('.clear')) {
            props.catalog.onClear?.();
          }
          return [];
        },
      },
      sessions: { ensure: async () => ({ workspaceId: 'w1', sessionId: 's1' }) },
      navigation: {
        openRoute() {},
        openSettings() {},
        compose() {},
        insertReference: setReference,
      },
    };
    return () => service;
  }, [props.catalog, props.ready]);
  return (
    <AppComposer
      uiServices={services}
      sessionId="s1"
      workspaceId="w1"
      sandboxMode="workspace-write"
      placement="transcript"
      pendingReference={reference}
      workspaces={[]}
      dispatch={(action) => {
        if (action.type === 'compose-reference') {
          setReference(action.reference);
        }
      }}
      onSend={() => undefined}
      onStop={() => undefined}
      onSelectWorkspace={() => undefined}
      onCreateWorkspace={() => undefined}
    />
  );
}

export async function renderSummonComposer(catalog?: ComposerCatalogFixture) {
  for (const owner of ['@topos/plugin-subagent', '@topos/plugin-team']) {
    await appUiModuleHost.setEnabled(owner, catalog !== undefined);
  }
  const ready = new Set<string>();
  const view = render(
    <Fixture catalog={catalog ?? { experts: [], teams: [], summoned: null }} ready={ready} />,
  );
  if (catalog !== undefined) {
    await waitFor(() => {
      if (ready.size !== 2) {
        throw new Error('插件选择尚未读取');
      }
    });
  }
  await act(async () => {
    await Promise.resolve();
  });
  return view;
}
