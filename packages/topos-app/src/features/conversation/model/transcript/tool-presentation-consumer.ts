import { summaryAfterReceipt, type ToolInputFields } from './tool-input.js';

/** App transcript 对工具展示回执的唯一归并规则。 */
export function applyToolPresentationReceipt<
  Row extends { readonly kind: string; readonly id: string } & ToolInputFields,
  State extends {
    readonly rows: readonly Row[];
    readonly lastSeq: number;
    readonly seen: ReadonlySet<string>;
  },
>(
  state: State,
  seq: number,
  seen: ReadonlySet<string>,
  callId: string,
  uiPresentation: unknown,
  runId: string | undefined,
  owner?: string | undefined,
): State {
  const id = `${runId ?? ''}::${callId}`;
  return {
    ...state,
    lastSeq: seq,
    seen,
    rows: state.rows.map((row) =>
      row.kind === 'tool' && row.id === id
        ? {
            ...row,
            summary: summaryAfterReceipt(row, uiPresentation),
            uiPresentation,
            ...(owner === undefined ? {} : { toolOwner: owner }),
          }
        : row,
    ),
  };
}
