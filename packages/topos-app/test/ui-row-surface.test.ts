import { expect, it } from 'vitest';
import { groupExtensionRows, visibleIdentityRows } from '@/ui-row-surface.js';
import type { GuiRow } from '@/transcript-model.js';

const row = (id: string, owner: string, priority: number): GuiRow => ({
  id,
  kind: 'extension',
  seq: 1,
  frozen: false,
  extensionOwner: owner,
  extensionKey: owner,
  displayIdentity: { namespace: 'resource', key: 'same', priority },
  extensionGroup: 'list',
});
it('同一展示身份选择可用的最高优先级，卸载后恢复低优先级且平级稳定', () => {
  const rows = [row('a', 'one', 0), row('b', 'two', 10), row('c', 'three', 10)];
  expect(visibleIdentityRows(rows, () => true).map(({ id }) => id)).toEqual(['b']);
  expect(
    visibleIdentityRows(rows, (entry) => entry.extensionOwner === 'one').map(({ id }) => id),
  ).toEqual(['a']);
  expect(rows).toHaveLength(3);
});
it('只合并相邻且同owner/group的扩展行，不跨文本或插件吞并', () => {
  const rows = [
    row('a', 'one', 0),
    row('b', 'one', 0),
    { id: 'text', kind: 'text' as const, frozen: true, seq: 2 },
    row('c', 'one', 0),
    row('d', 'two', 0),
  ];
  expect(
    groupExtensionRows(rows).map((entry) =>
      Array.isArray(entry) ? entry.map(({ id }) => id) : (entry as GuiRow).id,
    ),
  ).toEqual([['a', 'b'], 'text', ['c'], ['d']]);
});
