import { describe, expect, it } from 'vitest';

import { AGENT_ICON_KEYS, FALLBACK_ICON, FALLBACK_TONE } from '@/shared/lib/agent-identity.js';
import { presentationOf } from '@/shared/lib/presentation.js';

describe('呈现描述', () => {
  /**
   * **插件给一个不认识的图标名，界面不许崩、也不许留空。**
   *
   * 图标是闭集（`AGENT_ICON_KEYS`），而插件是外来的——它迟早会写一个我们没有的名字。
   * 降级只有一处定义（`FALLBACK_ICON`），因此判据落在"降级后落到哪一档"上。
   */
  it('认不出的图标名落到闭集里的降级档', () => {
    const view = presentationOf({ title: '重建索引', icon: 'definitely-not-an-icon' });
    expect(view?.icon).toBe(FALLBACK_ICON);
    expect(AGENT_ICON_KEYS).toContain(view?.icon);
  });

  it('认不出的色调落到中性档', () => {
    const view = presentationOf({ title: '重建索引', tone: 'chartreuse' });
    expect(view?.tone).toBe(FALLBACK_TONE);
  });

  it('认得出的图标与色调原样留着', () => {
    const view = presentationOf({ title: '重建索引', icon: 'database', tone: 'teal' });
    expect([view?.icon, view?.tone]).toEqual(['database', 'teal']);
  });

  /** 没有标题的描述画不出卡片：那时该退回通用提示行，而不是画一张无名卡。 */
  it('没有标题就不算一份描述', () => {
    expect(presentationOf({ blocks: [{ kind: 'text', text: '有正文没标题' }] })).toBeUndefined();
    expect(presentationOf('一句话')).toBeUndefined();
  });
});

describe('呈现描述的块', () => {
  /**
   * 键值表是全 app 唯一「未知字段照样渲染」的先例（专家卡）。插件想说的大多数东西
   * 都落在这里，因此**给几条就留几条**，一条都不许在读取这一步蒸发。
   */
  it('键值表把每一条都留下，非字符串的值也留得下来', () => {
    const view = presentationOf({
      title: '重建索引',
      blocks: [
        {
          kind: 'fields',
          fields: [
            { key: '文件', value: 128 },
            { key: '耗时', value: '3.4s' },
            { key: '跳过', value: { reason: 'binary' } },
          ],
        },
      ],
    });
    const block = view?.blocks[0];
    expect(block?.kind).toBe('fields');
    expect(block?.kind === 'fields' ? block.fields.map((one) => one.key) : []).toEqual([
      '文件',
      '耗时',
      '跳过',
    ]);
    expect(block?.kind === 'fields' ? block.fields[0]?.value : undefined).toBe('128');
  });

  /** 小标签的两种写法（裸字符串 / 带色调的对象）读出来是同一种形状。 */
  it('小标签收得下裸字符串，也收得下带色调的对象', () => {
    const view = presentationOf({
      title: '扫描',
      blocks: [{ kind: 'chips', chips: ['Read', { label: '出网', tone: 'rose' }] }],
    });
    const block = view?.blocks[0];
    expect(block?.kind === 'chips' ? block.chips : []).toEqual([
      { label: 'Read', tone: 'slate' },
      { label: '出网', tone: 'rose' },
    ]);
  });

  /**
   * **认不出的块整块丢掉**，不降级成一段 JSON——那是把内部形状泼给用户看。
   * 空块同样丢掉：一张什么都没有的表比没有更糟。
   */
  it('认不出的块与空块都不进描述', () => {
    const view = presentationOf({
      title: '扫描',
      blocks: [
        { kind: 'canvas', draw: 'circle' },
        { kind: 'fields', fields: [] },
        { kind: 'text', text: '还剩一块' },
      ],
    });
    expect(view?.blocks.map((one) => one.kind)).toEqual(['text']);
  });

  /**
   * **正文默认按纯文本呈现**：插件要 markdown 得自己说。缺省当 markdown 的话，
   * 一段普通文字里的下划线、星号会被当成语法吃掉。
   */
  it('正文不声明格式就按纯文本走', () => {
    const view = presentationOf({ title: '扫描', blocks: [{ kind: 'text', text: 'a_b_c' }] });
    const block = view?.blocks[0];
    expect(block?.kind === 'text' ? block.format : undefined).toBe('plain');
  });

  it('保留调用方声明的初始折叠状态与普通正文格式', () => {
    const view = presentationOf({
      title: '上下文记录',
      initiallyExpanded: false,
      blocks: [{ kind: 'text', text: '一段供用户阅读的正文', format: 'prose' }],
    });
    const block = view?.blocks[0];

    expect(view?.initiallyExpanded).toBe(false);
    expect(block?.kind === 'text' ? block.format : undefined).toBe('prose');
  });

  /**
   * **一切都有上限。** 插件可以发一万条，而 webview 会当场卡死。
   * 超出的截掉、不报错——与 `tool-input.ts` 对入参的处置同一条规矩。
   */
  it('条目多到能卡死界面时截断，而不是照单全收', () => {
    const items = Array.from({ length: 200 }, (_, index) => ({ label: `第 ${String(index)} 条` }));
    const view = presentationOf({ title: '扫描', blocks: [{ kind: 'items', items }] });
    const block = view?.blocks[0];
    const count = block?.kind === 'items' ? block.items.length : 0;
    expect(count).toBeLessThan(items.length);
    expect(count).toBeGreaterThan(0);
  });
});
