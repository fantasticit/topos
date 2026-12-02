/** 位置报告的形状与范围校验，避免几何字段成为任意载荷通道。 */
const BOOLEAN_REPORT_FIELDS = new Set(['active', 'absorbsActivity', 'dirty', 'composing']);
export function validRevealOffsets(
  value: unknown,
  maxCount: number,
  maxKeyLength: number,
): boolean {
  if (!Array.isArray(value) || value.length > maxCount) {
    return false;
  }
  const keys = new Set<string>();
  return value.every((offset: unknown) => {
    if (typeof offset !== 'object' || offset === null || Array.isArray(offset)) {
      return false;
    }
    const row = offset as Record<string, unknown>;
    if (Object.keys(row).length !== 3 || !['key', 'top', 'height'].every((key) => key in row)) {
      return false;
    }
    const valid =
      typeof row.key === 'string' &&
      row.key.trim() !== '' &&
      row.key.length <= maxKeyLength &&
      !keys.has(row.key) &&
      typeof row.top === 'number' &&
      Number.isFinite(row.top) &&
      row.top >= 0 &&
      typeof row.height === 'number' &&
      Number.isFinite(row.height) &&
      row.height > 0;
    if (valid) {
      keys.add(row.key as string);
    }
    return valid;
  });
}

export function revealOffsetsFitHeight(value: unknown, height: unknown): boolean {
  return (
    typeof height === 'number' &&
    Array.isArray(value) &&
    value.every(
      (offset: { top: number; height: number }) => offset.top + offset.height <= height + 1,
    )
  );
}

export function validReportField(
  key: string,
  value: unknown,
  limits: {
    maxHeight: number;
    maxCount: number;
    maxKeyLength: number;
    maxCaptionLength: number;
    maxLabelLength: number;
  },
): boolean {
  if (key === 'revealOffsets') {
    return validRevealOffsets(value, limits.maxCount, limits.maxKeyLength);
  }
  if (key === 'height') {
    return (
      typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= limits.maxHeight
    );
  }
  if (['count', 'pendingWrites'].includes(key)) {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
  }
  if (key === 'progressTone') {
    return value === 'neutral' || value === 'warning';
  }
  if (key === 'progress') {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
  }
  if (['caption', 'label'].includes(key)) {
    return validReportText(
      value,
      key === 'caption' ? limits.maxCaptionLength : limits.maxLabelLength,
    );
  }
  return BOOLEAN_REPORT_FIELDS.has(key) && typeof value === 'boolean';
}

function validReportText(value: unknown, maxLength: number): boolean {
  return typeof value === 'string' && value.trim() !== '' && value.length <= maxLength;
}
