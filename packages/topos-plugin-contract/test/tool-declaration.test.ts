import { describe, expect, it } from 'vitest';

import { PluginManifestError } from '@/index.js';
import { parseToolDeclarations } from '@/tool-declaration.js';

const BASE = {
  id: 'fixture_tool',
  title: '示例工具',
  icon: { kind: 'symbol', name: 'puzzle' },
};

function withSummary(summary: unknown): unknown {
  return { ...BASE, presentation: { kind: 'descriptor', version: 1, tone: 'blue', summary } };
}

describe('工具展示 descriptor 的摘要规格', () => {
  it('合法规格原样冻结进声明', () => {
    const [tool] = parseToolDeclarations([withSummary({ from: 'input', fields: ['name', 'id'] })]);

    expect(tool?.presentation).toEqual({
      kind: 'descriptor',
      version: 1,
      tone: 'blue',
      summary: { from: 'input', fields: ['name', 'id'] },
    });
    expect(Object.isFrozen(tool?.presentation?.summary)).toBe(true);
    expect(Object.isFrozen(tool?.presentation?.summary?.fields)).toBe(true);
  });

  it('不声明规格时声明里没有这一格', () => {
    const [tool] = parseToolDeclarations([
      { ...BASE, presentation: { kind: 'descriptor', version: 1, tone: 'blue' } },
    ]);

    expect(tool?.presentation).not.toHaveProperty('summary');
  });

  it.each([
    ['来源不是 input', { from: 'output', fields: ['name'] }],
    ['字段为空', { from: 'input', fields: [] }],
    ['字段超过四个', { from: 'input', fields: ['a', 'b', 'c', 'd', 'e'] }],
    ['字段不是字符串', { from: 'input', fields: ['a', 1] }],
    ['字段是空白', { from: 'input', fields: [' '] }],
    ['字段重复', { from: 'input', fields: ['a', 'a'] }],
    ['字段含层级', { from: 'input', fields: ['a.b'] }],
    ['含未知键', { from: 'input', fields: ['a'], format: 'x' }],
    ['不是对象', 'name'],
  ])('非法规格（%s）整份清单拒收', (_label, summary) => {
    expect(() => parseToolDeclarations([withSummary(summary)])).toThrowError(PluginManifestError);
  });
});

describe('工具对会话工具访问的开放标记', () => {
  it('声明了的工具带上标记，没声明的没有这一格；有无展示信息都一样', () => {
    const [bare, described, closed] = parseToolDeclarations([
      { id: 'fixture_bare', sessionAccess: true },
      {
        ...BASE,
        sessionAccess: true,
        presentation: { kind: 'descriptor', version: 1, tone: 'blue' },
      },
      { id: 'fixture_closed' },
    ]);

    expect(bare).toEqual({ id: 'fixture_bare', sessionAccess: true });
    expect(described?.sessionAccess).toBe(true);
    expect(described?.title).toBe(BASE.title);
    expect(closed).not.toHaveProperty('sessionAccess');
  });

  it.each([[false], ['yes'], [1], [null], [[]]])('取值 %j 整份清单拒收', (value) => {
    expect(() =>
      parseToolDeclarations([{ id: 'fixture_bare', sessionAccess: value }]),
    ).toThrowError(PluginManifestError);
  });
});
