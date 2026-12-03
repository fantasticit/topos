/** 不包含正文的、限定某窗口某份草稿和选区的单次插入凭证。 */
export interface ComposerInputTicket {
  readonly draftId: string;
  readonly revision: number;
  readonly capture: number;
  readonly from: number;
  readonly to: number;
}
export function parseComposerInputTicket(value: unknown): ComposerInputTicket | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  const row = value as Record<string, unknown>;
  if (
    Object.keys(row).sort().join(',') !== 'capture,draftId,from,revision,to' ||
    typeof row.draftId !== 'string' ||
    row.draftId.length > 256 ||
    row.draftId.length === 0
  ) {
    return null;
  }
  if (
    !['revision', 'capture', 'from', 'to'].every(
      (key) => Number.isSafeInteger(row[key]) && (row[key] as number) >= 0,
    ) ||
    (row.from as number) > (row.to as number)
  ) {
    return null;
  }
  return {
    draftId: row.draftId,
    revision: row.revision as number,
    capture: row.capture as number,
    from: row.from as number,
    to: row.to as number,
  };
}

export interface ComposerInputSubmission {
  readonly applied: boolean;
  readonly accepted: boolean;
}
