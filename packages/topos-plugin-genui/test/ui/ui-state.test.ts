import { afterEach, describe, expect, it } from 'vitest';
import { clearGenUiStateCache, createGenUiStore } from '@/ui/ui-state';
import { parseGenUiDocument } from '@/schema';

afterEach(clearGenUiStateCache);

describe('生成式界面会话内状态', () => {
  const document = parseGenUiDocument({
    items: [
      { type: 'input', id: 'title', label: '标题', value: '初始内容' },
      { type: 'checkbox', id: 'detail', label: '详情' },
      { type: 'select', id: 'choice', label: '选项', options: ['A', 'B'] },
      { type: 'slider', id: 'amount', label: '数量', min: 1, max: 10 },
    ],
  });
  it('缓存仅保留最近 50 份文档，淘汰和清除后不泄露旧输入', () => {
    const original = createGenUiStore(document, 'session:0');
    original.patch({ values: { title: '用户编辑内容' } });
    expect(createGenUiStore(document, 'session:0').snapshot().values.title).toBe('用户编辑内容');
    for (let index = 1; index <= 50; index += 1) {
      createGenUiStore(document, `session:${index}`);
    }
    expect(createGenUiStore(document, 'session:0').snapshot().values.title).toBe('初始内容');
    const restored = createGenUiStore(document, 'session:0');
    restored.patch({ values: { title: '另一段内容' } });
    clearGenUiStateCache();
    expect(createGenUiStore(document, 'session:0').snapshot().values.title).toBe('初始内容');
  });
  it('独立挂载共享同一份文档的提交锁，而不同会话互相隔离', () => {
    const first = createGenUiStore(document, 'session-a:doc');
    const second = createGenUiStore(document, 'session-a:doc');
    first.patch({ status: 'pending' });
    expect(second.snapshot().status).toBe('pending');
    expect(createGenUiStore(document, 'session-b:doc').snapshot()).toEqual({
      values: { title: '初始内容', detail: false, choice: 'A', amount: 1 },
      local: {},
      status: 'idle',
    });
  });
});
