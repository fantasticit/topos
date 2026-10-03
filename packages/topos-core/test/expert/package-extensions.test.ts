import { describe, expect, it } from 'vitest';

import { parseExpertPackage } from '@/expert/package.js';

const parse = (extensions: unknown) =>
  parseExpertPackage(
    '/pkg/expert.json',
    JSON.stringify({
      name: 'researcher',
      expertType: 'agent',
      agentName: 'researcher',
      extensions,
    }),
  );

describe('专家包插件扩展口袋', () => {
  it('原样保留插件命名空间数据，旧清单缺省为空表', () => {
    const value = { '@topos/plugin-example': { requirements: [{ id: 'research' }] } };

    expect(parse(value).extensions).toEqual(value);
    expect(parse(undefined).extensions).toEqual({});
  });

  it.each([null, [], 'plugin-data', 1])('拒绝不是对象的扩展口袋 %j', (value) => {
    expect(() => parse(value)).toThrow();
  });

  it('递归冻结扩展数据，调用方不能篡改已经过清单确认的声明', () => {
    const manifest = parse({ '@topos/plugin-example': { requirements: [{ id: 'research' }] } });
    const extension = manifest.extensions['@topos/plugin-example'] as {
      requirements: Array<{ id: string }>;
    };

    expect(Object.isFrozen(manifest.extensions)).toBe(true);
    expect(Object.isFrozen(extension)).toBe(true);
    expect(Object.isFrozen(extension.requirements)).toBe(true);
    expect(Object.isFrozen(extension.requirements[0])).toBe(true);
  });
});
