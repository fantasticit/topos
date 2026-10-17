import { expect, it } from 'vitest';

import { anchorHtml } from '@/store/html-anchors.js';

it('为可评论的 HTML 块生成稳定节点标识，同时保留原始字节', () => {
  const source =
    '<!doctype html><html><body><main><h1>标题</h1><p class="note">正文</p><script>const x = "<p>假节点</p>"</script></main></body></html>';
  const first = anchorHtml(source);
  expect(first).toContain('data-topos-node-id=');
  expect(first).toContain('<script>const x = "<p>假节点</p>"</script>');
  expect(first).toContain('class="note"');
  expect(first.match(/data-topos-node-id=/gu)).toHaveLength(3);
  expect(anchorHtml(first)).toBe(first);
});
