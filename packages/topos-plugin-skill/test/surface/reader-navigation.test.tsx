// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SurfaceConfigProvider } from '@topos/ui/shared/theme/SurfaceConfigProvider.js';
import { SkillReaderPage } from '@/surface/SkillReaderPage.js';
import type { LibraryCall } from '@/surface/library-client.js';

class Observer {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal('ResizeObserver', Observer);
afterEach(cleanup);
const computed = window.getComputedStyle.bind(window);
window.getComputedStyle = (element) => computed(element);
it('切文件先确认草稿；取消保留编辑，确认后只清除一次草稿并读取支持文件', async () => {
  const mock = vi.fn(async (method: string, params: Record<string, unknown> = {}) => {
    if (method === 'skill.document.list') {
      return {
        main: 'SKILL.md',
        files: [
          { path: 'SKILL.md', bytes: 10 },
          { path: 'notes.md', bytes: 10 },
        ],
      };
    }
    if (method === 'skill.document.read') {
      return {
        path: params.path ?? 'SKILL.md',
        revision: 'v1',
        body: '# source',
        editable: params.path === undefined,
      };
    }
    return {};
  });
  render(
    <SurfaceConfigProvider scheme="light" button={{ autoInsertSpace: false }}>
      <SkillReaderPage
        onClose={() => undefined}
        item={{
          name: 'guide',
          displayName: '方法',
          resource: { kind: 'local', origin: 'user', name: 'guide' },
        }}
        call={mock as LibraryCall}
        guard={{ current: (next) => next() }}
        actions={null}
        sources={null}
      />
    </SurfaceConfigProvider>,
  );
  fireEvent.click(await screen.findByRole('button', { name: '编辑主正文' }));
  fireEvent.change(screen.getByRole('textbox', { name: '主正文原文' }), {
    target: { value: 'changed' },
  });
  fireEvent.click(screen.getByRole('button', { name: /notes.md/u }));
  fireEvent.click(await screen.findByRole('button', { name: '取消' }));
  expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('changed');
  expect(
    mock.mock.calls.some(
      ([method, params]) => method === 'skill.document.read' && params?.path === 'notes.md',
    ),
  ).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: /notes.md/u }));
  fireEvent.click(await screen.findByRole('button', { name: '放弃修改' }));
  await waitFor(() =>
    expect(mock).toHaveBeenCalledWith(
      'skill.document.read',
      expect.objectContaining({ path: 'notes.md' }),
    ),
  );
  await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull());
  expect(mock.mock.calls.filter(([method]) => method === 'skill.reader.discard')).toHaveLength(1);
  expect(screen.queryByRole('button', { name: '编辑主正文' })).toBeNull();
});

it('目录依据实际渲染的章节定位，兼容不同 Markdown 标题语法', async () => {
  const scroll = vi.fn();
  Element.prototype.scrollIntoView = scroll;
  const call: LibraryCall = async function <T>(method: string) {
    if (method === 'skill.document.read') {
      return {
        path: 'SKILL.md',
        revision: 'v1',
        body: '# A\n\nTitle\n=====\n\n## B',
        editable: false,
      } as T;
    }
    return { files: [] } as T;
  };
  render(
    <SkillReaderPage
      onClose={() => undefined}
      item={{
        name: 'guide',
        displayName: '方法',
        resource: { kind: 'local', origin: 'builtin', name: 'guide' },
      }}
      call={call}
      guard={{ current: (next) => next() }}
      actions={null}
      sources={null}
    />,
  );
  const navigation = screen.getByRole('navigation', { name: '本文目录' });
  await waitFor(() => expect(navigation.querySelectorAll('button')).toHaveLength(3));
  fireEvent.click(navigation.querySelectorAll('button')[2]!);
  expect(scroll.mock.instances[0]).toBe(document.querySelector('article h2'));
});

it('抽屉内容挂载后恢复同一修订的阅读位置', async () => {
  const call: LibraryCall = async function <T>(method: string) {
    if (method === 'skill.document.read') {
      return { path: 'SKILL.md', revision: 'v1', body: '# A', editable: false } as T;
    }
    if (method === 'skill.reader.get') {
      return { position: { revision: 'v1', offset: 321 } } as T;
    }
    return { files: [] } as T;
  };
  render(
    <SkillReaderPage
      onClose={() => undefined}
      item={{
        name: 'guide',
        displayName: '方法',
        resource: { kind: 'local', origin: 'builtin', name: 'guide' },
      }}
      call={call}
      guard={{ current: (next) => next() }}
      actions={null}
      sources={null}
    />,
  );
  const article = await screen.findByRole('article');
  const pane = article.closest('.skill-document-pane') as HTMLDivElement;
  await waitFor(() => expect(pane.scrollTop).toBe(321));
});
