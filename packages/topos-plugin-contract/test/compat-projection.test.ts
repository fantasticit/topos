import { describe, expect, it } from 'vitest';

import { CompatProjectionSchemaError, parseCompatProjectionRulesV1 } from '@/compat-projection.js';

const copy = (pointer: string) => ({ op: 'copy', pointer });
const object = (fields: Record<string, unknown>) => ({
  op: 'object',
  fields: Object.entries(fields).map(([key, value]) => ({ key, value })),
});
const enumeration = (value: string) => ({ op: 'enum', value });
const array = (...items: unknown[]) => ({ op: 'array', items });

function rule(eventType = 'fixture.message') {
  const none = { kind: 'none' };
  return {
    eventType,
    model: {
      cases: [
        {
          when: [{ op: 'type', pointer: '/payload/text', value: 'string' }],
          then: object({
            version: { op: 'one' },
            kind: enumeration('operation'),
            operation: object({
              kind: enumeration('message'),
              role: enumeration('assistant'),
              content: array(object({ kind: enumeration('text'), text: copy('/payload/text') })),
            }),
          }),
        },
      ],
      else: none,
    },
    ui: { cases: [], else: none },
  };
}

describe('声明式历史投影规则 schema', () => {
  it('要求 claim 集与每个事件的 model/UI 规则精确一一对应', () => {
    expect(
      parseCompatProjectionRulesV1({ version: 1, events: [rule()] }, ['fixture.message']),
    ).toMatchObject({ version: 1, events: [{ eventType: 'fixture.message' }] });
    expect(() =>
      parseCompatProjectionRulesV1({ version: 1, events: [] }, ['fixture.message']),
    ).toThrow(/缺少/u);
    expect(() =>
      parseCompatProjectionRulesV1({ version: 1, events: [rule(), rule()] }, ['fixture.message']),
    ).toThrow(/重复/u);
    expect(() =>
      parseCompatProjectionRulesV1({ version: 1, events: [rule('fixture.extra')] }, [
        'fixture.message',
      ]),
    ).toThrow(/多余/u);
  });

  it('拒绝未知字段、未知版本、缺少显式 else 与任意 literal 正文', () => {
    expect(() =>
      parseCompatProjectionRulesV1({ version: 2, events: [rule()] }, ['fixture.message']),
    ).toThrow(CompatProjectionSchemaError);
    expect(() =>
      parseCompatProjectionRulesV1({ version: 1, events: [{ ...rule(), extra: true }] }, [
        'fixture.message',
      ]),
    ).toThrow(/未知字段/u);
    const missingElse = rule();
    delete (missingElse.model as { else?: unknown }).else;
    expect(() =>
      parseCompatProjectionRulesV1({ version: 1, events: [missingElse] }, ['fixture.message']),
    ).toThrow(/else/u);
    const literal = rule();
    literal.model.cases[0]!.then = { op: 'literal', value: '伪造正文' } as never;
    expect(() =>
      parseCompatProjectionRulesV1({ version: 1, events: [literal] }, ['fixture.message']),
    ).toThrow(/模板/u);
  });

  it('拒绝危险 pointer、非有限数和超限规则树', () => {
    const dangerous = rule();
    dangerous.model.cases[0]!.when[0]!.pointer = '/payload/__proto__/text';
    expect(() =>
      parseCompatProjectionRulesV1({ version: 1, events: [dangerous] }, ['fixture.message']),
    ).toThrow(/pointer/u);
    const nonFinite = rule();
    nonFinite.model.cases[0]!.when = [
      { op: 'equals', pointer: '/payload/value', value: Number.POSITIVE_INFINITY },
    ] as never;
    expect(() =>
      parseCompatProjectionRulesV1({ version: 1, events: [nonFinite] }, ['fixture.message']),
    ).toThrow(/有限/u);
    const deep = rule();
    let value: unknown = copy('/payload/text');
    for (let index = 0; index < 40; index += 1) {
      value = array(value);
    }
    deep.model.cases[0]!.then = value as never;
    expect(() =>
      parseCompatProjectionRulesV1({ version: 1, events: [deep] }, ['fixture.message']),
    ).toThrow(/深度/u);
  });

  it('分别限制 pointer 深度、规则数量与程序字符串总量', () => {
    const deepPointer = rule();
    deepPointer.model.cases[0]!.when[0]!.pointer = `/${Array.from(
      { length: 40 },
      () => 'payload',
    ).join('/')}`;
    expect(() =>
      parseCompatProjectionRulesV1({ version: 1, events: [deepPointer] }, ['fixture.message']),
    ).toThrow(/pointer.*深度/u);

    const tooManyCases = rule();
    tooManyCases.model.cases = Array.from({ length: 600 }, () => tooManyCases.model.cases[0]!);
    expect(() =>
      parseCompatProjectionRulesV1({ version: 1, events: [tooManyCases] }, ['fixture.message']),
    ).toThrow(/规则数量/u);

    const oversized = rule();
    oversized.model.cases[0]!.when = Array.from({ length: 8 }, (_, index) => ({
      op: 'equals',
      pointer: `/payload/${String(index)}/${'x'.repeat(40_000)}`,
      value: 'value',
    })) as never;
    expect(() =>
      parseCompatProjectionRulesV1({ version: 1, events: [oversized] }, ['fixture.message']),
    ).toThrow(/程序.*字节/u);
  });

  it('schema 不读取 accessor 数组项', () => {
    let read = false;
    const events: unknown[] = [];
    Object.defineProperty(events, '0', {
      enumerable: true,
      get() {
        read = true;
        return rule();
      },
    });
    events.length = 1;
    expect(() => parseCompatProjectionRulesV1({ version: 1, events }, ['fixture.message'])).toThrow(
      /data property/u,
    );
    expect(read).toBe(false);
  });
});
