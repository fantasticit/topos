import { describe, expect, it } from 'vitest';
import { createPresentationRegistry } from '@/presentation-registry';
import { replayBodyText } from '@/replay-presentation';
import { evaluateSummary } from '@/summary';
it('回放贡献按来源注册、冲突拒绝且卸载后消失', () => {
  const registry = createPresentationRegistry();
  const dispose = registry.register('one', {
    replay: {
      'custom.event': {
        label: '记录',
        summary: { kind: 'field', path: 'text' },
        body: { path: 'text' },
      },
    },
  });
  expect(registry.replay('custom.event')?.owner).toBe('one');
  expect(() =>
    registry.register('two', { replay: { 'custom.event': { label: '另一记录' } } }),
  ).toThrow();
  dispose();
  expect(registry.replay('custom.event')).toBeUndefined();
});
describe('声明式回放正文', () => {
  it('原样保留完整正文，列表模式只拼有效文本', () => {
    const text = ' x'.repeat(9000);
    expect(replayBodyText({ path: 'text' }, { text })).toBe(text);
    expect(
      replayBodyText(
        { path: 'payload.records', itemPath: 'text' },
        { payload: { records: [{ text: ' first ' }, null, { text: 9 }, { text: 'second' }] } },
      ),
    ).toBe('first\n\nsecond');
  });
  it('不读取原型字段，空正文不制造展开按钮', () => {
    expect(replayBodyText({ path: 'text' }, Object.create({ text: 'secret' }))).toBeUndefined();
    expect(replayBodyText({ path: 'records', itemPath: 'text' }, { records: [] })).toBeUndefined();
  });
  it('有限条件支持精确布尔值，不把缺失误判为true', () => {
    const spec = {
      kind: 'when',
      path: 'partial',
      equals: true,
      then: { kind: 'literal', text: 'partial' },
      else: { kind: 'field', path: 'text' },
    } as const;
    expect(evaluateSummary(spec, { partial: true, text: 'whole' })).toBe('partial');
    expect(evaluateSummary(spec, { text: 'whole' })).toBe('whole');
    expect(
      evaluateSummary(
        { kind: 'field', path: 'text' },
        { text: 'x'.repeat(120) },
        { limit: Infinity },
      ),
    ).toHaveLength(120);
  });
});
