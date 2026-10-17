import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { PageEditor } from '@/surface/collaboration/PageEditor.js';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('页面选区经沙箱消息接到评论输入，已有评论可回跳锚点', async () => {
  const callControl = vi.fn(async () => null);
  const page = {
    id: 'page-one',
    title: '仪表盘',
    version: 1,
    role: 'owner' as const,
    files: { 'index.html': '<main data-topos-node-id="region-one">收入趋势</main>' },
  };
  render(
    <PageEditor
      client={{ callControl }}
      page={page}
      comments={[{ id: 'comment-one', nodeId: 'region-one', body: '补充说明', resolved: false }]}
      members={[]}
      publishedVersion={null}
      onPublished={vi.fn()}
      onPage={vi.fn()}
      onComments={vi.fn()}
      onMembers={vi.fn()}
      onBack={vi.fn()}
    />,
  );
  const frame = screen.getByTitle('页面预览') as HTMLIFrameElement;
  const send = vi.spyOn(frame.contentWindow!, 'postMessage');
  fireEvent.click(screen.getByRole('button', { name: '评论' }));
  const nonce = (
    send.mock.calls.find(([value]) => (value as { type?: string }).type === 'set-mode')?.[0] as {
      nonce?: string;
    }
  )?.nonce;
  expect(nonce).toBeTruthy();
  window.dispatchEvent(
    new MessageEvent('message', {
      source: frame.contentWindow,
      data: {
        channel: 'topos-page-comment',
        nonce,
        type: 'selection',
        nodeId: 'region-one',
        excerpt: '收入趋势',
        rect: { x: 10, y: 20, width: 80, height: 30 },
      },
    }),
  );
  fireEvent.click(await screen.findByRole('button', { name: '在选中位置添加评论' }));
  fireEvent.change(screen.getByRole('textbox', { name: '新评论' }), {
    target: { value: '请补充同比说明' },
  });
  fireEvent.click(screen.getByRole('button', { name: '发表评论' }));
  await waitFor(() =>
    expect(callControl).toHaveBeenCalledWith('collab.comment', {
      pageId: 'page-one',
      nodeId: 'region-one',
      body: '请补充同比说明',
    }),
  );
  fireEvent.click(screen.getByRole('button', { name: '查看位置' }));
  expect(send).toHaveBeenCalledWith(
    expect.objectContaining({
      channel: 'topos-page-comment',
      type: 'locate',
      nodeId: 'region-one',
    }),
    '*',
  );
  const locateCalls = () =>
    send.mock.calls.filter(([value]) => (value as { type?: string }).type === 'locate').length;
  const beforeMobileLocate = locateCalls();
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  fireEvent.click(screen.getByRole('button', { name: '查看位置' }));
  await waitFor(() => expect(locateCalls()).toBeGreaterThan(beforeMobileLocate));
  expect(screen.queryByRole('complementary', { name: '页面评论' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '编辑 HTML' }));
  expect(screen.getByRole('button', { name: '评论' })).toBeTruthy();
  expect(screen.queryByRole('complementary', { name: '页面评论' })).toBeNull();
});

it('打开共享时退出评论模式，返回页面后不继续拦截页面操作', async () => {
  const page = {
    id: 'page-one',
    title: '仪表盘',
    version: 1,
    role: 'owner' as const,
    files: { 'index.html': '<main data-topos-node-id="region-one">收入趋势</main>' },
  };
  render(
    <PageEditor
      client={{ callControl: vi.fn(async () => null) }}
      page={page}
      comments={[]}
      members={[]}
      publishedVersion={null}
      onPublished={vi.fn()}
      onPage={vi.fn()}
      onComments={vi.fn()}
      onMembers={vi.fn()}
      onBack={vi.fn()}
    />,
  );
  const frame = screen.getByTitle('页面预览') as HTMLIFrameElement;
  const send = vi.spyOn(frame.contentWindow!, 'postMessage');
  fireEvent.click(screen.getByRole('button', { name: '评论' }));
  fireEvent.click(screen.getByRole('button', { name: /共.?享/u }));
  expect(screen.getByRole('button', { name: '评论' })).toBeTruthy();
  expect(send).toHaveBeenCalledWith(
    expect.objectContaining({
      channel: 'topos-page-comment',
      type: 'set-mode',
      enabled: false,
    }),
    '*',
  );
});

it('未保存草稿不能选区评论，打开评论时键盘焦点进入输入框', async () => {
  const page = {
    id: 'page-one',
    title: '仪表盘',
    version: 1,
    role: 'owner' as const,
    files: { 'index.html': '<main data-topos-node-id="region-one">收入趋势</main>' },
  };
  render(
    <PageEditor
      client={{ callControl: vi.fn(async () => null) }}
      page={page}
      comments={[]}
      members={[]}
      publishedVersion={null}
      onPublished={vi.fn()}
      onPage={vi.fn()}
      onComments={vi.fn()}
      onMembers={vi.fn()}
      onBack={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: '评论' }));
  await waitFor(() =>
    expect(screen.getByRole('textbox', { name: '新评论' })).toBe(document.activeElement),
  );
  fireEvent.click(screen.getByRole('button', { name: '返回页面' }));
  expect(screen.getByRole('button', { name: '评论' })).toBe(document.activeElement);
  fireEvent.click(screen.getByRole('button', { name: '编辑 HTML' }));
  fireEvent.change(screen.getByRole('textbox', { name: '页面 HTML' }), {
    target: { value: '<main data-topos-node-id="new">新内容</main>' },
  });
  fireEvent.click(screen.getByRole('button', { name: '评论' }));
  expect(screen.getByRole('button', { name: '评论' })).toBeTruthy();
  expect(screen.getByRole('status')).toBeTruthy();
});

it('页面版本更新清除旧选区和评论位置', async () => {
  const callControl = vi.fn(async () => null);
  const page = {
    id: 'page-one',
    title: '仪表盘',
    version: 1,
    role: 'owner' as const,
    files: { 'index.html': '<main data-topos-node-id="region-one">收入趋势</main>' },
  };
  const props = {
    client: { callControl },
    comments: [],
    members: [],
    publishedVersion: null,
    onPublished: vi.fn(),
    onPage: vi.fn(),
    onComments: vi.fn(),
    onMembers: vi.fn(),
    onBack: vi.fn(),
  };
  const rendered = render(<PageEditor {...props} page={page} />);
  const frame = screen.getByTitle('页面预览') as HTMLIFrameElement;
  const send = vi.spyOn(frame.contentWindow!, 'postMessage');
  fireEvent.click(screen.getByRole('button', { name: '评论' }));
  const nonce = (
    send.mock.calls.find(([value]) => (value as { type?: string }).type === 'set-mode')?.[0] as {
      nonce?: string;
    }
  )?.nonce;
  window.dispatchEvent(
    new MessageEvent('message', {
      source: frame.contentWindow,
      data: {
        channel: 'topos-page-comment',
        nonce,
        type: 'selection',
        nodeId: 'region-one',
        excerpt: '收入趋势',
        rect: { x: 10, y: 20, width: 80, height: 30 },
      },
    }),
  );
  expect(await screen.findByRole('button', { name: '在选中位置添加评论' })).toBeTruthy();
  rendered.rerender(
    <PageEditor
      {...props}
      page={{
        ...page,
        version: 2,
        files: { 'index.html': '<main data-topos-node-id="region-two">新内容</main>' },
      }}
    />,
  );
  await waitFor(() =>
    expect(screen.queryByRole('button', { name: '在选中位置添加评论' })).toBeNull(),
  );
  expect(screen.queryByText(/已选：/u)).toBeNull();
});
