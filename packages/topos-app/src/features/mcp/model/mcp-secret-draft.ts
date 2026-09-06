import { type McpSecretSummary } from '@/features/mcp/model/mcp-types.js';

export interface McpSecretDraft {
  readonly id: string;
  readonly name: string;
  readonly operation: 'preserve' | 'replace' | 'delete';
  readonly source: 'literal' | 'env';
  readonly value: string;
  readonly existing: boolean;
}

export function secretDraftsOf(
  existing: Readonly<Record<string, McpSecretSummary>>,
): readonly McpSecretDraft[] {
  return Object.entries(existing).map(([name, summary]) => ({
    id: `existing:${name}`,
    name,
    operation: 'preserve',
    source: summary.source === 'environment' ? 'env' : 'literal',
    value: summary.source === 'environment' ? (summary.name ?? '') : '',
    existing: true,
  }));
}

export function validateSecretDrafts(drafts: readonly McpSecretDraft[]): string | undefined {
  const names = new Set<string>();
  for (const draft of drafts) {
    const name = draft.name.trim();
    if (name === '') {
      return '请输入凭据字段名称。';
    }
    if (names.has(name)) {
      return `凭据字段名称「${name}」重复。`;
    }
    names.add(name);
    if (draft.operation !== 'replace') {
      continue;
    }
    if (draft.value === '') {
      return `请输入凭据字段「${name}」的替换值。`;
    }
    if (draft.source === 'env' && !/^[A-Za-z_][A-Za-z0-9_]*$/u.test(draft.value.trim())) {
      return `凭据字段「${name}」的环境变量名无效。`;
    }
  }
  return undefined;
}

export function secretPatchesOfDrafts(
  drafts: readonly McpSecretDraft[],
): Readonly<Record<string, unknown>> {
  const error = validateSecretDrafts(drafts);
  if (error !== undefined) {
    throw new Error(error);
  }
  return Object.fromEntries(
    drafts.flatMap((draft) => {
      if (draft.operation === 'preserve') {
        return [];
      }
      const name = draft.name.trim();
      if (draft.operation === 'delete') {
        return [[name, { operation: 'delete' }]];
      }
      return [
        [
          name,
          {
            operation: 'replace',
            value:
              draft.source === 'env'
                ? { source: 'env', name: draft.value.trim() }
                : { source: 'literal', value: draft.value },
          },
        ],
      ];
    }),
  );
}
