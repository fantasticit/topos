import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { parseToposPluginManifest } from '@topos/plugin-contract';
import { describe, expect, it } from 'vitest';

import { aggregateDeclaredInternals } from '@/index.js';

function manifest(id: string, declares: Record<string, unknown>) {
  return parseToposPluginManifest(
    JSON.stringify({
      name: id,
      version: '1.0.0',
      toposPlugin: {
        protocol: '1.8',
        runtime: { entry: 'dist/plugin.js' },
        capability: {
          key: id.replace(/\W/g, '-').replace(/^-+/, ''),
          title: '示例',
          description: '用于汇总用例。',
          defaultEnabled: true,
          dependencies: [],
          requires: [],
          modelSlots: [],
        },
        declares: {
          tools: [],
          prompts: [],
          controls: [],
          surfaces: [],
          appActions: [],
          events: [],
          interceptors: [],
          backgroundServices: [],
          providedSlots: [],
          consumedSlots: [],
          ...declares,
        },
      },
    }),
  );
}

const alpha = manifest('@scope/alpha', {
  storage: [
    { scope: 'user', purpose: '甲资料' },
    { scope: 'workspace', purpose: '乙配置' },
  ],
  internalTerms: ['aa', 'shared'],
});
const beta = manifest('@scope/beta', {
  storage: [{ scope: 'user', purpose: '乙配置' }],
  internalTerms: ['shared', 'bb'],
});
const silent = manifest('@scope/silent', {});

describe('aggregateDeclaredInternals', () => {
  it('没有任何插件时两格都是空', () => {
    expect(aggregateDeclaredInternals([])).toEqual({ storagePurposes: [], internalTerms: [] });
  });

  it('没有声明的插件不贡献任何东西', () => {
    expect(aggregateDeclaredInternals([silent])).toEqual({
      storagePurposes: [],
      internalTerms: [],
    });
  });

  it('单个插件按声明序汇总', () => {
    expect(aggregateDeclaredInternals([alpha])).toEqual({
      storagePurposes: ['甲资料', '乙配置'],
      internalTerms: ['aa', 'shared'],
    });
  });

  it('顺序与传入顺序无关，跨插件重复只留首个', () => {
    const forward = aggregateDeclaredInternals([alpha, beta, silent]);
    const shuffled = aggregateDeclaredInternals([silent, beta, alpha]);
    expect(shuffled).toEqual(forward);
    expect(forward).toEqual({
      storagePurposes: ['甲资料', '乙配置'],
      internalTerms: ['aa', 'shared', 'bb'],
    });
  });

  it('只含传入的集合：停用的插件，它的词与用途随之消失', () => {
    const remaining = aggregateDeclaredInternals([beta]);
    expect(remaining.internalTerms).not.toContain('aa');
    expect(remaining.storagePurposes).not.toContain('甲资料');
    expect(remaining.internalTerms).toEqual(['shared', 'bb']);
  });

  it('结果是冻结的', () => {
    const result = aggregateDeclaredInternals([alpha]);
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.internalTerms)).toBe(true);
    expect(Object.isFrozen(result.storagePurposes)).toBe(true);
  });

  it('源码里没有任何具体插件 id 字面量', () => {
    const source = readFileSync(
      fileURLToPath(new URL('../src/declared-internals.ts', import.meta.url)),
      'utf8',
    );
    expect(source).not.toMatch(/@topos\/plugin-(?!contract)/u);
  });
});
