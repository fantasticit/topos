import { expect, it } from 'vitest';

import { commentSelectionOf } from '@/surface/collaboration/comment-selection.js';

const source = {} as Window;
const page = '<main data-topos-node-id="region-one"><h1>标题</h1></main>';
const selection = {
  channel: 'topos-page-comment',
  nonce: 'session-one',
  type: 'selection',
  nodeId: 'region-one',
  excerpt: '标题',
  rect: { x: 10, y: 20, width: 80, height: 30 },
};

it('仅接收当前沙箱会话且锚点仍在页面内的选区', () => {
  const event = { source, data: selection } as MessageEvent;
  expect(commentSelectionOf(event, source, 'session-one', page)).toEqual({
    nodeId: 'region-one',
    excerpt: '标题',
    rect: { x: 10, y: 20, width: 80, height: 30 },
  });
  expect(commentSelectionOf(event, {} as Window, 'session-one', page)).toBeNull();
  expect(commentSelectionOf(event, source, 'other-session', page)).toBeNull();
  expect(commentSelectionOf(event, source, 'session-one', '<main>标题</main>')).toBeNull();
});

it('拒绝无效矩形，避免页面脚本越界摆放评论操作', () => {
  const event = {
    source,
    data: { ...selection, rect: { x: Number.POSITIVE_INFINITY, y: 1, width: 20, height: 20 } },
  } as MessageEvent;
  expect(commentSelectionOf(event, source, 'session-one', page)).toBeNull();
});
