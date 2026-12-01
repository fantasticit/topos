import { describe, expect, it } from 'vitest';
import { sessionExecutorOf } from '@/index.js';

/** 会话执行者身份是闭合的中性字段：名字 + 可选品牌种子；平台不解释种子的取值。 */
describe('会话执行者身份公开契约', () => {
  it('保留名字与品牌种子；没有种子时只保留名字', () => {
    expect(sessionExecutorOf({ name: '示例执行者', brand: 'seed-a' })).toEqual({
      name: '示例执行者',
      brand: 'seed-a',
    });
    expect(sessionExecutorOf({ name: '示例执行者' })).toEqual({ name: '示例执行者' });
  });

  it.each([
    null,
    'seed-a',
    {},
    { name: '' },
    { name: '   ' },
    { name: 7 },
    { name: 'x'.repeat(161) },
    { name: '示例执行者', brand: 7 },
    { name: '示例执行者', brand: '' },
    { name: '示例执行者', brand: 'x'.repeat(129) },
  ])('拒收无效执行者 %#', (value) => {
    expect(sessionExecutorOf(value)).toBeUndefined();
  });

  it('多余字段不进入结果', () => {
    expect(sessionExecutorOf({ name: '示例执行者', brand: 'seed-a', script: 'x' })).toEqual({
      name: '示例执行者',
      brand: 'seed-a',
    });
  });
});
