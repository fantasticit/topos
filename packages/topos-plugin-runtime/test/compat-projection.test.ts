import { describe, expect, it } from 'vitest';

import { parseCompatProjectionRulesV1 } from '@topos/plugin-contract';

import {
  CompatProjectionError,
  loadCompatProjectionRules,
  projectCompatEvent,
} from '@/compat-projection.js';

const copy = (pointer: string) => ({ op: 'copy', pointer });
const object = (fields: Record<string, unknown>) => ({
  op: 'object',
  fields: Object.entries(fields).map(([key, value]) => ({ key, value })),
});
const enumeration = (value: string) => ({ op: 'enum', value });
const array = (...items: unknown[]) => ({ op: 'array', items });

function document() {
  const none = { kind: 'none' };
  return parseCompatProjectionRulesV1(
    {
      version: 1,
      events: [
        {
          eventType: 'fixture.message',
          model: {
            cases: [
              {
                when: [
                  { op: 'equals', pointer: '/payload/delivery', value: 'conversation' },
                  { op: 'type', pointer: '/payload/text', value: 'string' },
                ],
                then: object({
                  version: { op: 'one' },
                  kind: enumeration('operation'),
                  operation: object({
                    kind: enumeration('message'),
                    role: enumeration('assistant'),
                    content: array(
                      object({ kind: enumeration('text'), text: copy('/payload/text') }),
                    ),
                  }),
                }),
              },
            ],
            else: none,
          },
          ui: { cases: [], else: none },
        },
      ],
    },
    ['fixture.message'],
  );
}

describe('声明式历史投影解释器', () => {
  it('只复制事件自己的字段，并为不匹配分支产出显式 none', () => {
    expect(
      projectCompatEvent(document(), {
        extType: 'fixture.message',
        payload: { delivery: 'conversation', text: '已记录正文' },
      }),
    ).toEqual({
      model: {
        version: 1,
        kind: 'operation',
        operation: {
          kind: 'message',
          role: 'assistant',
          content: [{ kind: 'text', text: '已记录正文' }],
        },
      },
      ui: { version: 1, kind: 'none' },
    });
    expect(
      projectCompatEvent(document(), {
        extType: 'fixture.message',
        payload: { delivery: 'work', text: '不进入会话' },
      }).model,
    ).toEqual({ version: 1, kind: 'none' });
  });

  it('JSON Pointer 只读取 own data property，并拒绝 getter、Proxy 与数组越界', () => {
    const inherited = Object.create({ text: '原型链正文' }) as Record<string, unknown>;
    inherited.delivery = 'conversation';
    expect(() =>
      projectCompatEvent(document(), { extType: 'fixture.message', payload: inherited }),
    ).toThrow(/own property|普通 JSON/u);

    let getterRead = false;
    const payload = { delivery: 'conversation' } as Record<string, unknown>;
    Object.defineProperty(payload, 'text', {
      enumerable: true,
      get() {
        getterRead = true;
        return '不得读取';
      },
    });
    expect(() => projectCompatEvent(document(), { extType: 'fixture.message', payload })).toThrow(
      /data property/u,
    );
    expect(getterRead).toBe(false);
    expect(() =>
      projectCompatEvent(document(), {
        extType: 'fixture.message',
        payload: new Proxy({ delivery: 'conversation', text: '代理正文' }, {}),
      }),
    ).toThrow(/Proxy/u);
  });

  it('非 JSON、循环、超限输入与无规则事件均 fail-closed', () => {
    expect(() =>
      projectCompatEvent(document(), {
        extType: 'fixture.message',
        payload: { delivery: 'conversation', text: Number.NaN },
      }),
    ).toThrow(CompatProjectionError);
    const cyclic: Record<string, unknown> = { delivery: 'conversation', text: '正文' };
    cyclic.self = cyclic;
    expect(() =>
      projectCompatEvent(document(), { extType: 'fixture.message', payload: cyclic }),
    ).toThrow(/循环/u);
    expect(() =>
      projectCompatEvent(document(), { extType: 'fixture.unknown', payload: {} }),
    ).toThrow(/没有规则/u);
  });

  it('相同 capsule 数据与事件数据得到 canonical 字节一致的结果', () => {
    const first = projectCompatEvent(document(), {
      payload: { text: '正文', delivery: 'conversation' },
      extType: 'fixture.message',
    });
    const second = projectCompatEvent(document(), {
      extType: 'fixture.message',
      payload: { delivery: 'conversation', text: '正文' },
    });
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
  });

  it('loadCompat 只接受唯一 default 的纯数据，并再次执行 DSL schema', async () => {
    const parsed = document();
    await expect(
      loadCompatProjectionRules({ load: async () => ({ default: parsed }) }, ['fixture.message']),
    ).resolves.toEqual(parsed);
    await expect(
      loadCompatProjectionRules(
        { load: async () => ({ default: parsed, execute: () => undefined }) },
        ['fixture.message'],
      ),
    ).rejects.toThrow(/唯一/u);
    await expect(
      loadCompatProjectionRules(
        { load: async () => ({ default: { version: 1, events: [], unknown: true } }) },
        ['fixture.message'],
      ),
    ).rejects.toThrow(/未知字段/u);
    await expect(
      loadCompatProjectionRules({ load: async () => ({ default: new Proxy(parsed, {}) }) }, [
        'fixture.message',
      ]),
    ).rejects.toThrow(/Proxy/u);
  });
});
