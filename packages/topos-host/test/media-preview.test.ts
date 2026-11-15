import { truncate, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';
import { startListening } from '@/listen.js';
import { mintToken } from '@/token.js';

import { openWorkspace, withHost } from './support.js';

it('音视频控制面只发短期凭据，HTTP 按 Range 读取并拒绝未知地址', async () => {
  await withHost(async (host) => {
    await openWorkspace(host);
    const root = (await host.workspaceOf('w1')).scope.root;
    await writeFile(path.join(root, "user's.mp4"), Buffer.from('0123456789'));
    await writeFile(path.join(root, 'empty.mp3'), '');
    await writeFile(path.join(root, 'large.mp4'), Buffer.from('large'));
    await truncate(path.join(root, 'large.mp4'), 16 * 1024 * 1024);
    const result = await dispatchControl(host, {
      jsonrpc: '2.0',
      id: 1,
      method: 'workspace.browser.read',
      params: { workspaceId: 'w1', path: "user's.mp4" },
    });
    if (!('result' in result)) {
      throw new Error('预览凭据未签发');
    }
    const preview = result.result as { bytes: string; mediaPreviewToken: string };
    expect(preview.bytes).toBe('');
    const empty = await dispatchControl(host, {
      jsonrpc: '2.0',
      id: 3,
      method: 'workspace.browser.read',
      params: { workspaceId: 'w1', path: 'empty.mp3' },
    });
    expect('result' in empty ? empty.result : null).toMatchObject({ bytes: '' });
    expect('result' in empty ? empty.result : null).not.toHaveProperty('mediaPreviewToken');
    const large = await dispatchControl(host, {
      jsonrpc: '2.0',
      id: 2,
      method: 'workspace.browser.read',
      params: { workspaceId: 'w1', path: 'large.mp4' },
    });
    expect('result' in large ? (large.result as { bytes: string }).bytes : null).toBe('');
    const listening = await startListening({ host, token: mintToken() });
    try {
      const base = `http://127.0.0.1:${String(listening.port)}/media-preview/`;
      const response = await fetch(`${base}${preview.mediaPreviewToken}`, {
        headers: { range: 'bytes=3-6' },
      });
      expect([
        response.status,
        response.headers.get('content-range'),
        await response.text(),
      ]).toEqual([206, 'bytes 3-6/10', '3456']);
      const denied = await fetch(`${base}unknown`);
      expect(denied.status).toBe(404);
      const download = await fetch(`${base}${preview.mediaPreviewToken}?download=1`, {
        method: 'HEAD',
      });
      expect(download.headers.get('content-disposition')).toBe(
        "attachment; filename*=UTF-8''user%27s.mp4",
      );
      const invalid = await fetch(`${base}${preview.mediaPreviewToken}`, {
        headers: { range: 'bytes=50-60' },
      });
      expect(invalid.status).toBe(416);
      const release = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 4,
        method: 'workspace.browser.release',
        params: { token: preview.mediaPreviewToken },
      });
      expect('result' in release ? release.result : null).toEqual({ released: true });
      expect((await fetch(`${base}${preview.mediaPreviewToken}`)).status).toBe(404);
    } finally {
      await listening.close();
    }
  });
});
