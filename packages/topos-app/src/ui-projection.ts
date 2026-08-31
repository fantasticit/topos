import type { UiRowMutation, UiOwnedRow, UiProjectedRow } from '@topos/ui-extension';

import { appUiExtensions } from './ui-extensions.js';
import type { GuiRow, TranscriptState } from './transcript-model.js';
import { insertRow, upsertNamed } from './transcript-rows.js';

function applyMutation(
  rows: readonly GuiRow[],
  mutation: UiRowMutation,
  owner: string,
  key: string,
  seq: number,
  runId?: string,
): readonly GuiRow[] {
  const id = mutation.op === 'remove' ? mutation.id : mutation.row.id;
  if (typeof id !== 'string' || !id.startsWith(`${owner}:`)) {
    throw new Error('插件投影不得修改其他所有者的行');
  }
  if (mutation.op === 'remove') {
    return rows.filter((row) => row.id !== id);
  }
  if (
    !['insert', 'upsert'].includes(mutation.op) ||
    !['notice', 'text', 'extension'].includes(mutation.row.kind) ||
    typeof mutation.row.text !== 'string'
  ) {
    throw new Error('插件投影不是受支持的行变更');
  }
  validateSurface(mutation.row);
  const projected = immutableCopy(mutation.row);
  const row: GuiRow = {
    id,
    kind: mutation.row.kind,
    text: mutation.row.text,
    preview: mutation.row.text,
    status: mutation.row.status,
    name: mutation.row.name,
    seq,
    frozen: mutation.row.frozen ?? true,
    displayIdentity: projected.displayIdentity,
    references: projected.references,
    activity: projected.activity,
    extensionGroup: mutation.row.group,
    extensionOwner: owner,
    extensionKey: key,
    ...(mutation.row.kind === 'extension'
      ? {
          extensionData: projected.payload,
          extensionPlacement: mutation.row.placement ?? 'body',
        }
      : {}),
  };
  if (mutation.op === 'upsert') {
    return upsertNamed(rows, row, runId);
  }
  if (rows.some((existing) => existing.id === id)) {
    throw new Error('插件投影重复插入同一行');
  }
  return insertRow(rows, row, runId);
}

function validateSurface(row: UiProjectedRow): void {
  if (row.group !== undefined && (typeof row.group !== 'string' || row.group === '')) {
    throw new Error('插件投影分组必须是非空标识');
  }
  const identity = row.displayIdentity;
  if (
    identity !== undefined &&
    (typeof identity.namespace !== 'string' ||
      identity.namespace === '' ||
      typeof identity.key !== 'string' ||
      identity.key === '' ||
      !Number.isFinite(identity.priority))
  ) {
    throw new Error('插件投影展示身份无效');
  }
}

/** 投影失败原子回退到原有 L0 路径；不向插件暴露宿主行集合。 */
export function applyUiProjection(
  state: TranscriptState,
  seq: number,
  seen: ReadonlySet<string>,
  event: Record<string, unknown>,
  runId?: string,
): TranscriptState | undefined {
  if (typeof event.type !== 'string') {
    return undefined;
  }
  const contribution = appUiExtensions.keyed('transcript.row', event.type);
  if (contribution?.project === undefined) {
    return undefined;
  }
  try {
    const changes = contribution.project(immutableCopy(event), {
      seq,
      runId,
      ownedRows: ownedRowsOf(state.rows, contribution.owner),
    });
    const rows = changes.reduce(
      (current, change) =>
        applyMutation(current, change, contribution.owner, contribution.key, seq, runId),
      state.rows,
    );
    return { rows, lastSeq: seq, seen };
  } catch {
    return undefined;
  }
}

function ownedRowsOf(rows: readonly GuiRow[], owner: string): readonly UiOwnedRow[] {
  return immutableCopy(
    rows
      .filter((row) => row.extensionOwner === owner)
      .map((row) => ({
        id: row.id,
        kind: row.kind === 'notice' || row.kind === 'text' ? row.kind : 'extension',
        text: row.text ?? '',
        payload: row.extensionData,
        seq: row.seq,
        runId: row.runId,
        status: row.status,
        name: row.name,
        placement: row.extensionPlacement,
        group: row.extensionGroup,
        displayIdentity: row.displayIdentity,
        frozen: row.frozen,
        references: row.references,
        activity: row.activity,
      })),
  );
}

function immutableCopy<T>(value: T): T {
  const clone = structuredClone(value);
  const freeze = (entry: unknown): void => {
    if (typeof entry !== 'object' || entry === null || Object.isFrozen(entry)) {
      return;
    }
    Object.freeze(entry);
    for (const nested of Object.values(entry)) {
      freeze(nested);
    }
  };
  freeze(clone);
  return clone;
}
