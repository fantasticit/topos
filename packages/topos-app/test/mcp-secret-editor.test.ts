import { describe, expect, it } from 'vitest';

import {
  secretDraftsOf,
  secretPatchesOfDrafts,
  validateSecretDrafts,
} from '@/mcp-secret-editor.js';

describe('MCP 秘密字段编辑', () => {
  it('把保留、删除、环境变量替换和受限存储替换转换为三态补丁', () => {
    const drafts = secretDraftsOf({
      KEEP: { configured: true, source: 'stored' },
      DELETE: { configured: true, source: 'stored' },
      ENV: { configured: true, source: 'environment', name: 'OLD_ENV' },
    });
    const changed = drafts.map((draft) => {
      if (draft.name === 'DELETE') {
        return { ...draft, operation: 'delete' as const };
      }
      if (draft.name === 'ENV') {
        return {
          ...draft,
          operation: 'replace' as const,
          source: 'env' as const,
          value: 'NEW_ENV',
        };
      }
      return draft;
    });

    expect(
      secretPatchesOfDrafts([
        ...changed,
        {
          id: 'new:0',
          name: 'TOKEN',
          operation: 'replace',
          source: 'literal',
          value: 'secret-value',
          existing: false,
        },
      ]),
    ).toEqual({
      DELETE: { operation: 'delete' },
      ENV: { operation: 'replace', value: { source: 'env', name: 'NEW_ENV' } },
      TOKEN: { operation: 'replace', value: { source: 'literal', value: 'secret-value' } },
    });
  });

  it('拒绝空名称、重复名称和无效环境变量名', () => {
    expect(
      validateSecretDrafts([
        {
          id: 'new:0',
          name: '',
          operation: 'replace',
          source: 'literal',
          value: 'value',
          existing: false,
        },
      ]),
    ).toBe('请输入秘密字段名称。');
    expect(
      validateSecretDrafts([
        {
          id: 'new:0',
          name: 'TOKEN',
          operation: 'replace',
          source: 'literal',
          value: 'one',
          existing: false,
        },
        {
          id: 'new:1',
          name: 'TOKEN',
          operation: 'replace',
          source: 'env',
          value: 'invalid-name',
          existing: false,
        },
      ]),
    ).toBe('秘密字段名称「TOKEN」重复。');
  });
});
