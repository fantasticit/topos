import { describe, expect, it } from 'vitest';
import { countsOf } from '@/ui/statistics';
describe('插件统计输入', () => {
  it('从自己的统计字段读取计数', () => {
    expect(
      countsOf({
        statistics: { plugins: { '@topos/plugin-skill': { invocations: { alpha: 4, beta: 1 } } } },
      }),
    ).toEqual({ alpha: 4, beta: 1 });
  });
  it('忽略畸形输入和无效计数', () => {
    expect(countsOf(null)).toEqual({});
    expect(
      countsOf({
        statistics: {
          plugins: {
            '@topos/plugin-skill': { invocations: { bad: -1, invalid: NaN, wrong: '2', good: 2 } },
          },
        },
      }),
    ).toEqual({ good: 2 });
  });
});
