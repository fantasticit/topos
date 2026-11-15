import { expect, it } from 'vitest';

import { createHtmlPreviewStore, grantHtmlPreview } from '@/html-preview.js';
import { startListening } from '@/listen.js';
import { mintToken } from '@/token.js';

import { withHost } from './support.js';

it('HTML预览短期凭据会过期且账本有容量上限', () => {
  let now = 0;
  let serial = 0;
  const store = createHtmlPreviewStore({
    now: () => now,
    mint: () => String(++serial),
    ttlMs: 100,
    capacity: 2,
  });
  const first = store.grant('<p>first</p>');
  const second = store.grant('<p>second</p>');
  const third = store.grant('<p>third</p>');
  expect([
    store.read(first),
    store.read(second)?.includes('second'),
    store.read(third)?.includes('third'),
  ]).toEqual([undefined, true, true]);
  now = 100;
  expect(store.read(third)).toBeUndefined();
});

it('HTML预览HTTP面只凭短期地址返回隔离文档，不接受猜测地址', async () => {
  await withHost(async (host) => {
    const listening = await startListening({ host, token: mintToken() });
    try {
      const token = grantHtmlPreview(
        host,
        '<html><body><script>document.body.dataset.ran="yes"</script></body></html>',
      );
      const base = `http://127.0.0.1:${String(listening.port)}/html-preview/`;
      const [allowed, denied] = await Promise.all([
        fetch(`${base}${token}`),
        fetch(`${base}wrong`),
      ]);
      const body = await allowed.text();
      expect([
        allowed.status,
        denied.status,
        allowed.headers.get('content-security-policy')?.includes("connect-src 'none'"),
        body.includes('document.body.dataset.ran="yes"'),
      ]).toEqual([200, 404, true, true]);
    } finally {
      await listening.close();
    }
  });
});
