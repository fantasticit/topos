import { expect, it } from 'vitest';
import type { UiContribution } from '@topos/ui-extension';
import { hydrateLegacyReference } from '@/legacy-reference.js';
const source: UiContribution<'mention.source'> = {
  owner: 'fixture',
  id: 'fixture:ref',
  slot: 'mention.source',
  key: 'custom',
  label: '引用',
  mount: () => undefined,
  parseLegacy: () => ({ id: 'one', label: 'one', rest: '正文' }),
};
it('唯一所有者可恢复旧引用，宿主不判断领域种类', () => {
  expect(hydrateLegacyReference('/old 正文', [source])).toBe('@custom{one} 正文');
});
it('缺少提供者或多个提供者声明同一旧文本时保留原始事实', () => {
  expect(hydrateLegacyReference('/old 正文', [])).toBe('/old 正文');
  expect(
    hydrateLegacyReference('/old 正文', [source, { ...source, owner: 'second', key: 'second' }]),
  ).toBe('/old 正文');
});
it('兼容解析器失败或返回畸形数据不破坏历史', () => {
  expect(
    hydrateLegacyReference('/old 正文', [
      {
        ...source,
        parseLegacy() {
          throw new Error('bad');
        },
      },
    ]),
  ).toBe('/old 正文');
  expect(
    hydrateLegacyReference('/old 正文', [
      { ...source, parseLegacy: () => ({ id: '', label: '', rest: '' }) },
    ]),
  ).toBe('/old 正文');
});
