// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildWikiSnapshot } from '@topos/plugin-wiki/browser';
import { WikiPane } from '@/surface/ui/WikiPane.js';
import { slashSubmissionOf } from '@topos/ui/shared/lib/slash.js';

afterEach(cleanup);
const snapshot = buildWikiSnapshot([
  { path: 'gen/index.md', text: '# 目录\n[[alpha]]' },
  { path: 'gen/alpha.md', text: '# Alpha\n内容关键词\n[来源](../raw/source.md)' },
  { path: 'raw/source.md', text: '# 原文' },
]);
function setup(initialized = true) {
  const onCompose = vi.fn();
  const refresh = vi.fn();
  const view = render(
    <WikiPane
      workspaceId="one"
      workspaces={[{ id: 'one', name: 'One' }]}
      onWorkspace={vi.fn()}
      onCompose={onCompose}
      port={{ snapshot: { ...snapshot, initialized }, loading: false, error: undefined, refresh }}
    />,
  );
  return { ...view, onCompose, refresh };
}
describe('知识库阅读与接线', () => {
  it('类型筛选使用轻量标签并按知识与资料切换结果', () => {
    const { container } = setup();
    const tabs = screen.getByRole('tablist', { name: '知识库内容类型' });
    expect(tabs.querySelectorAll('[role="tab"]')).toHaveLength(3);
    expect(screen.getByRole('tab', { name: '全部' }).getAttribute('aria-selected')).toBe('true');

    fireEvent.click(screen.getByRole('tab', { name: '资料' }));
    expect(screen.getByRole('tab', { name: '资料' }).getAttribute('aria-selected')).toBe('true');
    expect(container.querySelectorAll('[data-wiki-page]')).toHaveLength(1);

    fireEvent.click(screen.getByRole('tab', { name: '知识' }));
    expect(container.querySelectorAll('[data-wiki-page]')).toHaveLength(2);
  });

  it('全文查找、切换页面和来源回跳使用实际文件路径', () => {
    const { container } = setup();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '内容关键词' } });
    expect(container.querySelectorAll('[data-wiki-page]')).toHaveLength(1);
    fireEvent.click(container.querySelector('[data-wiki-page="gen/alpha.md"]')!);
    expect(container.querySelector('[aria-current="page"]')?.getAttribute('data-wiki-page')).toBe(
      'gen/alpha.md',
    );
    const sourceButton = screen.getByRole('button', { name: '原文' });
    fireEvent.click(sourceButton);
    expect(container.querySelector('article')?.textContent).toBe('原文');
  });
  it('未初始化入口和整理入口把用户意图交回输入框', () => {
    const { onCompose } = setup(false);
    const buttons = screen.getAllByRole('button');
    fireEvent.click(buttons.at(-1)!);
    const text = onCompose.mock.calls[0]?.[0] as string;
    expect(
      slashSubmissionOf(text, [
        { name: 'wiki', summary: '', action: { kind: 'send', template: 'INGEST {args}' } },
      ]).text,
    ).toBe(text);
  });
});

it('真实 Markdown 正文中的双链可以点击打开页面', () => {
  const { container } = setup();
  const link = container.querySelector('article a');
  expect(link).not.toBeNull();
  fireEvent.click(link!);
  expect(container.querySelector('[aria-current="page"]')?.getAttribute('data-wiki-page')).toBe(
    'gen/alpha.md',
  );
});

it('关系图中的节点可打开对应知识页面', () => {
  const { container } = setup();
  fireEvent.click(screen.getByText('关系图', { exact: true }));
  const node = container.querySelector('svg g[aria-label="Alpha"]');
  expect(node).not.toBeNull();
  fireEvent.keyDown(node!, { key: 'Enter' });
  expect(container.querySelector('[aria-current="page"]')?.getAttribute('data-wiki-page')).toBe(
    'gen/alpha.md',
  );
  expect(container.querySelector('article')).not.toBeNull();
});

it('同一片段链接重复点击都重新定位标题', () => {
  const original = Element.prototype.scrollIntoView;
  const scroll = vi.fn();
  Element.prototype.scrollIntoView = scroll;
  try {
    const content = buildWikiSnapshot([
      { path: 'gen/index.md', text: '[细节](#细节)\n\n## 细节\n内容' },
    ]);
    const { container } = render(
      <WikiPane
        workspaceId="one"
        workspaces={[]}
        onWorkspace={vi.fn()}
        onCompose={vi.fn()}
        port={{ snapshot: content, loading: false, error: undefined, refresh: vi.fn() }}
      />,
    );
    fireEvent.click(container.querySelector('article a')!);
    fireEvent.click(container.querySelector('article a')!);
    expect(scroll).toHaveBeenCalledTimes(2);
  } finally {
    Element.prototype.scrollIntoView = original;
  }
});

it('纯文本来源保留原始换行、缩进和代码字符，不套用 Markdown 语法', () => {
  const text =
    '3.3 工具流水线\nexport function apply(ctx) {\n  ctx.register(tool)\n}\n\n- 原始条目\n<config>raw</config>';
  const content = buildWikiSnapshot([{ path: 'raw/source.txt', text }]);
  const { container } = render(
    <WikiPane
      workspaceId="one"
      workspaces={[]}
      onWorkspace={vi.fn()}
      onCompose={vi.fn()}
      port={{ snapshot: content, loading: false, error: undefined, refresh: vi.fn() }}
    />,
  );
  expect(container.querySelector('article pre')?.textContent).toBe(text);
  expect(container.querySelector('article ul')).toBeNull();
});

it('阅读历史返回原页，整理与提问沿用当前页面', () => {
  const { container, onCompose } = setup();
  fireEvent.click(container.querySelector('article a')!);
  fireEvent.click(screen.getByRole('button', { name: '围绕此页提问' }));
  expect(onCompose.mock.calls[0]?.[0]).toContain('wiki/gen/alpha.md');
  fireEvent.click(screen.getByRole('button', { name: '返回上一页' }));
  expect(container.querySelector('[aria-current="page"]')?.getAttribute('data-wiki-page')).toBe(
    'gen/index.md',
  );
  fireEvent.click(screen.getByRole('button', { name: '交给 AI 整理' }));
  expect(onCompose.mock.calls[1]?.[0]).toContain('wiki/gen/index.md');
});

it('删除当前文件后清理导航历史', async () => {
  const remove = vi.fn().mockResolvedValue(undefined);
  const { container } = render(
    <WikiPane
      workspaceId="one"
      workspaces={[]}
      onWorkspace={vi.fn()}
      onCompose={vi.fn()}
      port={{ snapshot, loading: false, error: undefined, refresh: vi.fn(), remove }}
    />,
  );
  fireEvent.click(container.querySelector('article a')!);
  fireEvent.click(screen.getByRole('button', { name: '文件操作：gen/alpha.md' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: '删除文件' }));
  fireEvent.click(await screen.findByRole('button', { name: /^删\s*除$/ }));
  await waitFor(() => expect(remove).toHaveBeenCalledWith('gen/alpha.md'));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  fireEvent.click(screen.getByRole('button', { name: '返回上一页' }));
  expect(screen.getByRole('button', { name: '返回上一页' }).hasAttribute('disabled')).toBe(true);
});
