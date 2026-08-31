import { describe, expect, it } from 'vitest';
import { walkGenUiNodes } from '@/schema-invariants';
import { parseGenUiDocument } from '@/schema';

describe('界面节点遍历', () => {
  it('拒绝浏览器会自动修正的滑块默认值及溢出的区间', () => {
    const base = { type: 'slider', id: 'amount', label: '数量', min: 0, max: 10, step: 2 };
    expect(() => parseGenUiDocument({ items: [{ ...base, value: 3 }] })).toThrow();
    expect(() => parseGenUiDocument({ items: [{ ...base, min: -1e308, max: 1e308 }] })).toThrow();
    expect(
      parseGenUiDocument({ items: [{ ...base, min: 0.1, max: 1, step: 0.1, value: 0.3 }] }).items,
    ).toHaveLength(1);
  });
  it('在容器及页签内查找到所有动作和输入', () => {
    const document = parseGenUiDocument({
      items: [
        {
          type: 'card',
          items: [
            {
              type: 'tabs',
              tabs: [
                { label: '表单', items: [{ type: 'input', id: 'name', label: '名称' }] },
                { label: '操作', items: [{ type: 'button', label: '继续', action: 'continue' }] },
              ],
            },
          ],
        },
      ],
    });
    expect([...walkGenUiNodes(document.items)].map((node) => node.type)).toEqual([
      'card',
      'tabs',
      'input',
      'button',
    ]);
  });
});
