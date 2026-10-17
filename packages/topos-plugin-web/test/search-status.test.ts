/**
 * 「搜索服务」状态行十档（design §2.2）：由 `searchServiceOf` 的结论细分，一档一条，穷举。
 * 同时钉住「可用三档 ⇔ `searchServiceOf` 答 ready」——状态行说可用，工具就一定装。
 */
import type { ResolvedModelProfile } from '@topos/core';
import { describe, expect, it } from 'vitest';

import { webSettingsOf } from '@/config';
import { searchServiceOf } from '@/runtime';
import { SEARCH_STATUS_KINDS, type SearchStatusKind } from '@/settings-contract';
import { searchStatusOf, type SearchBindingFacts } from '@/search-status';

const DEEPSEEK = 'https://api.deepseek.com/v1';
const OTHER = 'https://llm.test/v1';

function facts(baseUrl: string, credentialMissing = false): SearchBindingFacts {
  return {
    profile: { baseUrl, auth: 'bearer' } as ResolvedModelProfile,
    credentialMissing,
  };
}

const CASES: readonly (readonly [
  SearchStatusKind,
  SearchBindingFacts | undefined,
  Readonly<Record<string, unknown>>,
])[] = [
  ['unbound', undefined, {}],
  ['provider-unknown', facts(DEEPSEEK), { provider: 'nope' }],
  ['credential-missing', facts(DEEPSEEK, true), {}],
  ['endpoint-invalid-deepseek', facts(DEEPSEEK), { baseUrl: 'http://search.test/m' }],
  ['endpoint-invalid-other', facts(OTHER), { baseUrl: 'http://search.test/m' }],
  ['channel-unsupported', facts(OTHER), {}],
  ['confirm-required', facts(OTHER), { baseUrl: 'https://search.test/m' }],
  ['ready-default', facts(DEEPSEEK), {}],
  ['ready-override', facts(DEEPSEEK), { baseUrl: 'https://search.test/m' }],
  [
    'ready-other-channel',
    facts(OTHER),
    { baseUrl: 'https://search.test/m', allowNonDeepseekChannel: true },
  ],
];

describe('「搜索服务」状态行判档', () => {
  it.each(CASES)('%s', (kind, binding, search) => {
    expect(searchStatusOf(binding, webSettingsOf({ search }, {}))).toBe(kind);
  });

  it('十档穷举：用例覆盖到枚举里的每一档', () => {
    expect(new Set(CASES.map(([kind]) => kind))).toEqual(new Set(SEARCH_STATUS_KINDS));
  });

  it('可用三档恰好是 searchServiceOf 答 ready 的那些（凭据缺失除外：工具装着但调用必败）', () => {
    for (const [kind, binding, search] of CASES) {
      const settings = webSettingsOf({ search }, {});
      const ready = searchServiceOf(binding, settings).kind === 'ready';
      expect([kind, kind.startsWith('ready-')]).toEqual([
        kind,
        ready && binding?.credentialMissing !== true,
      ]);
    }
  });
});
