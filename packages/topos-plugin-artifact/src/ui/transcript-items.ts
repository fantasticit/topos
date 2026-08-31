import type { LibraryRow } from './contracts.js';
import { ARTIFACT_UI_OWNER } from './library-control.js';
import { asLibrary } from './library-records.js';

export interface ArtifactTurnInput {
  readonly rows: readonly unknown[];
  readonly sessionId?: string | undefined;
  readonly workspaceId?: string | undefined;
  readonly runId?: string | undefined;
}

export function turnInputOf(input: unknown): ArtifactTurnInput {
  const row = objectOf(input);
  return {
    rows: Array.isArray(row.rows) ? row.rows : [],
    sessionId: stringOf(row.sessionId),
    workspaceId: stringOf(row.workspaceId),
    runId: stringOf(row.runId),
  };
}

function objectOf(input: unknown): Record<string, unknown> {
  return typeof input === 'object' && input !== null ? (input as Record<string, unknown>) : {};
}

function stringOf(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

export function liveItemsOf(input: ArtifactTurnInput): readonly LibraryRow[] {
  return input.rows.flatMap((value) => {
    const row = objectOf(value);
    if (row.extensionOwner !== ARTIFACT_UI_OWNER) {
      return [];
    }
    const artifact = objectOf(row.extensionData);
    const origin = objectOf(artifact.origin);
    return asLibrary([
      {
        ...artifact,
        workspaceId: input.workspaceId,
        sessionId: origin.sessionId ?? input.sessionId,
        runId: origin.runId ?? row.runId ?? input.runId,
      },
    ]);
  });
}

/** 实时发布先到时即显示；历史目录补齐清理和交付状态，不重复放置同一件文件。 */
export function mergeTurnItems(
  live: readonly LibraryRow[],
  history: readonly LibraryRow[],
): readonly LibraryRow[] {
  const byId = new Map(live.map((item) => [item.id, item]));
  for (const item of history) {
    byId.set(item.id, item);
  }
  return [...byId.values()];
}
