import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert } from 'antd';
import type { UiServices } from '@topos/ui-extension';

import { LibraryPane } from './AppLibrary.js';
import type { LibraryRow } from './contracts.js';
import { ARTIFACT_UI_OWNER, loadAllArtifacts, retrievePayloadOf } from './library-control.js';
import { explainArtifact } from './library-explain.js';
import { MarkdownContext } from './PluginMarkdown.js';

export function LibraryRoute({
  services,
  input,
}: {
  readonly services: UiServices;
  readonly input?: unknown;
}) {
  const [items, setItems] = useState<readonly LibraryRow[]>([]);
  const [error, setError] = useState<string>();
  const generation = useRef(0);
  const control = services.control;
  useEffect(
    () => () => {
      generation.current += 1;
    },
    [],
  );
  const refresh = useCallback(
    (kind: string) => {
      if (control === undefined) {
        return;
      }
      const request = ++generation.current;
      setError(undefined);
      void loadAllArtifacts(control, { kind }).then(
        (rows) => {
          if (generation.current === request) {
            setItems(rows);
          }
        },
        (cause: unknown) => {
          if (generation.current === request) {
            setError(cause instanceof Error ? cause.message : String(cause));
          }
        },
      );
    },
    [control],
  );
  if (control === undefined) {
    return (
      <section data-view="library">
        <Alert type="info" title="资料库暂不可用" description="请连接后台服务后重试。" />
      </section>
    );
  }
  const paramsOf = (id: string) => {
    const workspaceId = items.find((item) => item.id === id)?.workspaceId;
    return { id, ...(workspaceId === undefined ? {} : { workspaceId }) };
  };
  return (
    <MarkdownContext.Provider value={services.markdown}>
      {error === undefined ? null : (
        <Alert type="error" title="无法加载资料库" description={error} />
      )}
      <LibraryPane
        openId={selectedArtifactOf(input)}
        items={items}
        onKindChange={refresh}
        onRetrieve={async (id) =>
          retrievePayloadOf(await control.call(`${ARTIFACT_UI_OWNER}.retrieve`, paramsOf(id)))
        }
        onExplain={(id) => explainArtifact(control, id, paramsOf(id).workspaceId)}
        onReveal={async (id) => {
          await control.call(`${ARTIFACT_UI_OWNER}.reveal`, paramsOf(id));
        }}
      />
    </MarkdownContext.Provider>
  );
}

function selectedArtifactOf(input: unknown): string | undefined {
  if (typeof input !== 'object' || input === null || !('parameters' in input)) {
    return undefined;
  }
  const params = input.parameters;
  return typeof params === 'object' &&
    params !== null &&
    'artifactId' in params &&
    typeof params.artifactId === 'string'
    ? params.artifactId
    : undefined;
}
