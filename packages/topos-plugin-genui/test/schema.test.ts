import { describe, expect, it } from 'vitest';
import { GenUiValidationError, parseGenUiDocument } from '@/schema';

describe('生成式界面文档', () => {
  it('输入默认值与动作回传使用相同的 4096 字符上限', () => {
    expect(() =>
      parseGenUiDocument({
        items: [{ type: 'input', id: 'notes', label: '备注', value: 'x'.repeat(4097) }],
      }),
    ).toThrow(GenUiValidationError);
    expect(
      parseGenUiDocument({
        items: [{ type: 'input', id: 'notes', label: '备注', value: 'x'.repeat(4096) }],
      }).items,
    ).toHaveLength(1);
  });
  it('读取受约束的文本与表单并隔离调用方对象', () => {
    const document = { items: [{ type: 'text', content: '内容' }] };
    const parsed = parseGenUiDocument(document);
    expect(parsed).toEqual(document);
    expect(parsed).not.toBe(document);
    expect(parseGenUiDocument(JSON.stringify(document))).toEqual(document);
  });
  it('拒绝不受支持的节点与任意透传属性', () => {
    for (const input of [
      { items: [{ type: 'html', content: '<script />' }] },
      { items: [{ type: 'text', content: '内容', onClick: 'run()' }] },
      { items: [{ type: 'text', content: 123 }] },
      { version: 2, items: [] },
      { items: [], url: 'http://localhost' },
      null,
    ]) {
      expect(() => parseGenUiDocument(input)).toThrow(GenUiValidationError);
    }
  });
  it('限制深度、节点数量、输入长度并拒绝可执行对象和非有限数', () => {
    let node: unknown = { type: 'text', content: '内容' };
    for (let i = 0; i < 8; i += 1) {
      node = { type: 'col', items: [node] };
    }
    const invalid = [
      { items: [node] },
      { items: [{ type: 'col', items: Array.from({ length: 200 }, () => ({ type: 'divider' })) }] },
      { items: [{ type: 'text', content: 'x'.repeat(8_193) }] },
      { items: [{ type: 'stat', label: '值', value: Number.NaN }] },
      { items: [{ type: 'text', content: '内容', action: () => undefined }] },
      ' '.repeat(65_537),
    ];
    for (const input of invalid) {
      expect(() => parseGenUiDocument(input)).toThrow(GenUiValidationError);
    }
  });
  it('拒绝重复或敏感输入标识与互相矛盾的组件数据', () => {
    const cases = [
      [{ type: 'input', id: 'password', label: '输入' }],
      [{ type: 'input', id: 'value', label: 'API Token' }],
      [{ type: 'input', id: '__proto__', label: '输入' }],
      [
        { type: 'input', id: 'a', label: '输入' },
        { type: 'checkbox', id: 'a', label: '选择' },
      ],
      [{ type: 'slider', id: 'amount', label: '数量', min: 10, max: 1 }],
      [{ type: 'slider', id: 'amount', label: '数量', min: 0, max: 10, step: 0 }],
      [{ type: 'slider', id: 'amount', label: '数量', min: 0, max: 10, value: 11 }],
      [{ type: 'select', id: 'choice', label: '选择', options: ['A'], value: 'B' }],
      [{ type: 'table', columns: ['A'], rows: [[1, 2]] }],
      [
        {
          type: 'quiz',
          question: '问题',
          options: [
            { label: 'A', correct: false },
            { label: 'B', correct: false },
          ],
        },
      ],
      [{ type: 'chart', kind: 'donut', data: [{ label: 'A', value: -1 }] }],
    ];
    for (const items of cases) {
      expect(() => parseGenUiDocument({ items })).toThrow(GenUiValidationError);
    }
  });
});
