import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { CommentsPane } from '@/surface/collaboration/CommentsPane.js';

afterEach(cleanup);

const page = {
  id: 'page-one',
  title: '仪表盘',
  version: 1,
  role: 'reader' as const,
  files: { 'index.html': '<main data-topos-node-id="region-one">收入趋势</main>' },
};

it('页面选区直接成为评论位置，只读受邀成员也能提交', async () => {
  const callControl = vi.fn(async () => null);
  render(
    <CommentsPane
      client={{ callControl }}
      page={page}
      comments={[]}
      members={[]}
      selection={{
        nodeId: 'region-one',
        excerpt: '收入趋势',
        rect: { x: 1, y: 1, width: 20, height: 20 },
      }}
      onUpdate={vi.fn()}
      onClose={vi.fn()}
      onLocate={vi.fn()}
    />,
  );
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
  expect(screen.queryByRole('button', { name: '标记已解决' })).toBeNull();
});

it('评论卡片可回跳到仍存在的节点，删除后保留正文但不提供无效定位', () => {
  const onLocate = vi.fn();
  render(
    <CommentsPane
      client={{ callControl: vi.fn(async () => null) }}
      page={page}
      comments={[
        { id: 'one', nodeId: 'region-one', body: '保留这段', resolved: false },
        { id: 'two', nodeId: 'removed', body: '旧位置', resolved: false },
      ]}
      members={[]}
      onUpdate={vi.fn()}
      onClose={vi.fn()}
      onLocate={onLocate}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: '查看位置' }));
  expect(onLocate).toHaveBeenCalledWith('region-one');
  expect(screen.getByText('旧位置')).toBeTruthy();
  expect(screen.getByText('原位置已删除')).toBeTruthy();
});
