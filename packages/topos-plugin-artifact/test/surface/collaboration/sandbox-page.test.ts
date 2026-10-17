import { expect, it } from 'vitest';

import { sandboxPageOf } from '@/surface/collaboration/sandbox-page.js';

it('HTML 运行于不透明沙箱，仅通过受控数据库消息接口通信', () => {
  const source = sandboxPageOf('<h1>报告</h1>', 'session-nonce', 'null');
  expect(source).toContain("connect-src 'none'");
  expect(source).toContain("Object.defineProperty(window, 'toposPage'");
  expect(source).toContain('session-nonce');
  expect(source).toContain('<h1>报告</h1>');
});

it('同页引用的脚本与样式解析到页面版本内的文件', () => {
  const source = sandboxPageOf(
    '<link rel="stylesheet" href="style.css"><script src="app.js"></script><main>页面</main>',
    'session-nonce',
    'null',
    {
      'index.html': '<main>页面</main>',
      'style.css': 'main { color: red; }',
      'app.js': 'document.body.dataset.loaded = "yes";',
    },
  );
  expect(source).toContain('data:text/css;charset=utf-8,');
  expect(source).toContain('data:text/javascript;charset=utf-8,');
  expect(source).not.toContain('href="style.css"');
  expect(source).not.toContain('src="app.js"');
});

it('宿主 CSP nonce 同时授予数据库代理与页面脚本，且保留父框架的导航限制', () => {
  const source = sandboxPageOf(
    '<style>main { display: block; }</style><main>页面</main><script>window.ready = true</script>',
    'session-nonce',
    'null',
    {},
    'parent-nonce',
  );
  expect(source).toContain('<script nonce="parent-nonce">');
  expect(source).toContain('<style nonce="parent-nonce">');
  expect(source).toContain('<script nonce="parent-nonce">window.ready = true</script>');
  expect(source).toContain("frame-src 'none'");
});

it('预览中内置评论选区通道，默认浏览态不拦截页面点击', () => {
  const source = sandboxPageOf(
    '<main data-topos-node-id="region-one">内容</main>',
    'session-nonce',
    'null',
  );
  expect(source).toContain('topos-page-comment');
  expect(source).toContain('if (!enabled) return;');
  expect(source).toContain('data-topos-node-id');
});
