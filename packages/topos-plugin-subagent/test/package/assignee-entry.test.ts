import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { ExpertName } from '@topos/core';
import { describe, expect, it } from 'vitest';

import {
  SUBAGENT_ASSIGNEE_KIND as rootKind,
  subagentAssignee as rootAssignee,
  subagentParamsOf as rootParamsOf,
} from '@/index.js';
import { SUBAGENT_ASSIGNEE_KIND, subagentAssignee, subagentParamsOf } from '@/assignee.js';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const manifest = JSON.parse(readFileSync(path.join(packageRoot, 'package.json'), 'utf8')) as {
  readonly exports?: Record<string, { readonly types?: string; readonly import?: string }>;
};

describe('Subagent 指派信封窄入口', () => {
  it('公共导出精确指向独立产物', () => {
    expect(manifest.exports?.['./assignee']).toEqual({
      types: './dist/assignee.d.ts',
      import: './dist/assignee.js',
    });
  });

  it('根入口与窄入口保持同一份函数和常量引用', () => {
    expect(rootKind).toBe(SUBAGENT_ASSIGNEE_KIND);
    expect(rootAssignee).toBe(subagentAssignee);
    expect(rootParamsOf).toBe(subagentParamsOf);
  });

  it('只认本 owner 的信封并兼容历史额外字段', () => {
    const expert = 'reviewer' as ExpertName;
    expect(subagentAssignee(expert)).toEqual({
      kind: 'extension',
      extKind: SUBAGENT_ASSIGNEE_KIND,
      params: { expert },
    });
    expect(
      subagentParamsOf({
        kind: 'extension',
        extKind: SUBAGENT_ASSIGNEE_KIND,
        params: { expert, mode: 'one-shot' },
      }),
    ).toEqual({ expert });
    expect(
      subagentParamsOf({ kind: 'extension', extKind: 'another.owner', params: { expert } }),
    ).toBeUndefined();
  });
});
