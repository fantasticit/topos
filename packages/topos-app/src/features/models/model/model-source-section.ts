/**
 * 「设置 → 模型」里定位到某个来源的分节标识（U01：失败块直达该来源）。
 * 写与读收在同一处，两边各拼一份字符串的话，改一处就会静默落回第一个来源。
 */
export function modelSourceSection(sourceKey: string, edit: boolean): string {
  return `${edit ? 'source-edit' : 'source'}:${sourceKey}`;
}

export function modelSourceOfSection(
  section: string | undefined,
): { readonly sourceKey: string; readonly edit: boolean } | undefined {
  const match = /^(source|source-edit):(.+)$/.exec(section ?? '');
  return match === null ? undefined : { sourceKey: match[2]!, edit: match[1] === 'source-edit' };
}
