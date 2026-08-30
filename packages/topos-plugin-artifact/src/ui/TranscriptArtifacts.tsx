import { useEffect, useState } from 'react';
import { Alert } from 'antd';
import { FileText } from 'lucide-react';
import type { UiServices } from '@topos/ui-extension';

import type { LibraryRow } from './contracts.js';
import { ExplainOverlay, PreviewOverlay } from './AppLibrary.js';
import { useLibraryOperations } from './use-library-operations.js';
import { explainArtifact } from './library-explain.js';
import { ARTIFACT_UI_OWNER, loadAllArtifacts, retrievePayloadOf } from './library-control.js';
import { liveItemsOf, mergeTurnItems, type ArtifactTurnInput } from './transcript-items.js';
import { sessionArtifactsOf } from './session-files.js';
import { MarkdownContext } from './PluginMarkdown.js';
import { humanBytes } from './human-bytes.js';
import styles from './artifact-transcript.module.css';

export function TranscriptArtifacts(props: {
  readonly input: ArtifactTurnInput;
  readonly services: UiServices;
}) {
  const { input, services } = props;
  const [history, setHistory] = useState<readonly LibraryRow[]>([]);
  const control = services.control;
  useEffect(() => {
    let cancelled = false;
    setHistory([]);
    if (control !== undefined && input.sessionId !== undefined && input.runId !== undefined) {
      void loadAllArtifacts(control).then(
        (rows) => {
          if (!cancelled) {
            setHistory(
              rows.filter((row) => row.sessionId === input.sessionId && row.runId === input.runId),
            );
          }
        },
        () => undefined,
      );
    }
    return () => {
      cancelled = true;
    };
  }, [control, input.sessionId, input.runId]);
  const live = liveItemsOf(input);
  const items =
    input.sessionId === undefined
      ? live
      : sessionArtifactsOf(mergeTurnItems(live, history), input.sessionId);
  const paramsOf = (id: string) => ({
    id,
    workspaceId: items.find((item) => item.id === id)?.workspaceId ?? input.workspaceId,
  });
  const operations = useLibraryOperations({
    onRetrieve:
      control === undefined
        ? undefined
        : async (id) =>
            retrievePayloadOf(await control.call(`${ARTIFACT_UI_OWNER}.retrieve`, paramsOf(id))),
    onExplain:
      control === undefined
        ? undefined
        : (id) => explainArtifact(control, id, paramsOf(id).workspaceId),
    onReveal:
      control === undefined
        ? undefined
        : async (id) => {
            await control.call(`${ARTIFACT_UI_OWNER}.reveal`, paramsOf(id));
          },
  });
  const { preview, explained: explanation, error } = operations;
  const open = (item: LibraryRow): void => {
    if (control === undefined) {
      services.navigation?.openRoute(`plugin:${ARTIFACT_UI_OWNER}:library`);
      return;
    }
    operations.open(item);
  };
  if (items.length === 0) {
    return null;
  }
  return (
    <MarkdownContext.Provider value={services.markdown}>
      <section
        className={styles.turnArtifacts}
        data-turn-artifacts="true"
        data-turn-artifact-count={String(items.length)}
        aria-label="本轮产物"
      >
        <div className={styles.artifactShelf} data-artifact-shelf="true">
          {items.map((item) => (
            <button
              type="button"
              key={item.id}
              className={styles.artifact}
              data-artifact-card={item.id}
              data-row="artifact"
              title={`${item.name} · ${humanBytes(item.bytes)}`}
              onClick={() => void open(item)}
            >
              <span className={styles.artifactIcon} aria-hidden>
                <FileText />
              </span>
              <span className={styles.artifactName}>{item.name}</span>
            </button>
          ))}
        </div>
        {error === undefined ? null : (
          <Alert type="error" message="无法打开文件" description={error} />
        )}
        {preview === null ? null : (
          <PreviewOverlay
            item={preview}
            metadata={items.find((item) => item.id === preview.id)}
            onClose={operations.closePreview}
            onReveal={control === undefined ? undefined : operations.reveal}
          />
        )}
        {explanation === null ? null : (
          <ExplainOverlay explained={explanation} onClose={operations.closeExplained} />
        )}
      </section>
    </MarkdownContext.Provider>
  );
}
