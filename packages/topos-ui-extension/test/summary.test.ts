import { describe, expect, it } from 'vitest';

import { evaluateSummary, type SummarySpec } from '@/summary.js';

describe('有限摘要表达式', () => {
  it('按声明读取和组合字段，缺失项不产生多余分隔符', () => {
    const spec: SummarySpec = {
      kind: 'join',
      separator: ' / ',
      items: [
        { kind: 'field', path: 'target.name' },
        { kind: 'firstLine', value: { kind: 'field', path: 'body' } },
      ],
    };
    expect(evaluateSummary(spec, { target: { name: ' alpha ' }, body: 'beta\ngamma' })).toBe(
      'alpha / beta',
    );
    expect(evaluateSummary(spec, { body: 'beta' })).toBe('beta');
  });

  it('计数、映射与缺省值是显式的纯数据操作', () => {
    const spec: SummarySpec = {
      kind: 'coalesce',
      items: [
        { kind: 'count', path: 'items', suffix: ' units' },
        { kind: 'map', value: { kind: 'field', path: 'state' }, labels: { done: 'complete' } },
        { kind: 'literal', text: 'fallback' },
      ],
    };
    expect(evaluateSummary(spec, { items: [] })).toBe('0 units');
    expect(evaluateSummary(spec, { state: 'done' })).toBe('complete');
    expect(evaluateSummary(spec, { state: 'unknown' })).toBe('unknown');
    expect(evaluateSummary(spec, {})).toBe('fallback');
  });

  it('命名空间查询只接收声明的键，查不到则保留原标识', () => {
    const spec: SummarySpec = {
      kind: 'lookup',
      namespace: 'fixture.items',
      value: { kind: 'field', path: 'id' },
    };
    expect(
      evaluateSummary(spec, { id: 'one' }, { lookup: (namespace, id) => `${namespace}:${id}` }),
    ).toBe('fixture.items:one');
    expect(evaluateSummary(spec, { id: 'one' })).toBe('one');
    expect(evaluateSummary(spec, {})).toBeUndefined();
  });

  it('恶意或错误表达式不执行代码、遍历原型或无限递归', () => {
    const recursive = { kind: 'firstLine' } as { kind: 'firstLine'; value: SummarySpec };
    recursive.value = recursive;
    expect(evaluateSummary(recursive, {})).toBeUndefined();
    expect(
      evaluateSummary({ kind: 'field', path: 'inherited' }, Object.create({ inherited: 'hidden' })),
    ).toBeUndefined();
    expect(evaluateSummary({ kind: 'unknown' } as never, {})).toBeUndefined();
    expect(
      evaluateSummary(
        { kind: 'lookup', namespace: 'fixture', value: { kind: 'literal', text: 'key' } },
        {},
        {
          lookup: () => {
            throw new Error('离线');
          },
        },
      ),
    ).toBeUndefined();
  });

  it('摘要有统一输出上限，集合输入可取首个非空文本', () => {
    expect(
      evaluateSummary({ kind: 'field', path: 'values' }, { values: ['', ' first ', 'second'] }),
    ).toBe('first');
    expect(evaluateSummary({ kind: 'literal', text: 'x'.repeat(200) }, {})?.length).toBe(80);
  });
});
