import { expect, it } from 'vitest';

import { createHtmlPreviewStore, grantHtmlPreview, htmlPreviewDocument } from '@/html-preview.js';
import { startListening } from '@/listen.js';
import { mintToken } from '@/token.js';
import { dispatchControl } from '@/control.js';

import { artifactControlRequest, withArtifactHost } from './artifact-control-fixture.js';
import { openWorkspace, publishDelivered, withHost } from './support.js';

it('HTML预览文档先安装布局桥再保留文件自身脚本', () => {
  const document = htmlPreviewDocument(
    '<html><head><meta http-equiv="Content-Security-Policy" content="script-src none"></head><body><script>document.body.dataset.ran="yes"</script></body></html>',
  );
  expect([
    document.indexOf('topos.html-preview.layout.v1') < document.indexOf('script-src none'),
    document.includes('document.body.dataset.ran="yes"'),
  ]).toEqual([true, true]);
});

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

it('library.retrieve为HTML签短期预览凭据但不返回宿主地址', async () => {
  await withArtifactHost(async (host) => {
    await openWorkspace(host);
    const artifact = await publishDelivered(host, 'w1', 'report.html', {
      content: new TextEncoder().encode('<script>document.body.dataset.ran="yes"</script>'),
      mediaType: 'text/html',
    });
    const response = await dispatchControl(
      host,
      artifactControlRequest(1, 'library.retrieve', { id: artifact.id }),
    );
    const result = 'result' in response ? (response.result as Record<string, unknown>) : {};
    expect([
      typeof result.htmlPreviewToken,
      Object.keys(result).some((key) => /url/iu.test(key)),
    ]).toEqual(['string', false]);
  });
});
