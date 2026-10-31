import { expect, it } from 'vitest';

import { createPluginHtmlPreviewAccess } from '@/plugin-html-preview-access.js';
import { createPluginNativeRevealAccess } from '@/plugin-native-reveal-access.js';
import { createPluginPlatformContext } from '@/plugin-platform-context.js';
import type { RevealCommand } from '@/reveal.js';
import { startListening } from '@/listen.js';
import { mintToken } from '@/token.js';

import { withHost } from './support.js';

it('控制上下文区分可运行能力与未知能力，并拒绝不存在的模型槽', async () => {
  await withHost(async (host) => {
    const context = createPluginPlatformContext(host);
    await expect(context.capabilities?.isAvailable?.('fixture-alpha')).resolves.toBe(true);
    await expect(context.capabilities?.isAvailable?.('fixture-absent')).resolves.toBe(false);
    await expect(context.models?.isBound?.('fixture.absent')).resolves.toBe(false);
    await expect(context.models?.isBound?.('fixture.alpha:vector')).resolves.toBe(false);
  });
});

it('原生揭示端口只接收目标与选中判据，并复用宿主的平台命令', async () => {
  const commands: RevealCommand[] = [];
  const access = createPluginNativeRevealAccess({
    platform: 'darwin',
    run: async (command) => {
      commands.push(command);
    },
  });

  await access.reveal('/workspace/out/report.md', true);
  await access.reveal('/workspace/out', false);

  expect(commands).toEqual([
    { command: 'open', args: ['-R', '/workspace/out/report.md'] },
    { command: 'open', args: ['/workspace/out'] },
  ]);
});

it('宿主没有对应文件管理器命令时，原生揭示端口明确拒绝', async () => {
  const access = createPluginNativeRevealAccess({ platform: 'sunos' });

  await expect(access.reveal('/workspace/out/report.md', true)).rejects.toMatchObject({
    code: 'REVEAL_UNSUPPORTED',
  });
});

it('HTML 预览端口与原生揭示端口独立注入同一份插件控制上下文', async () => {
  await withHost(async (host) => {
    const context = createPluginPlatformContext(host);

    expect([typeof context.nativeReveal?.reveal, typeof context.htmlPreview?.grant]).toEqual([
      'function',
      'function',
    ]);
    expect(context.nativeReveal).not.toBe(context.htmlPreview);

    const direct = createPluginHtmlPreviewAccess(host);
    const listening = await startListening({ host, token: mintToken() });
    try {
      const first = context.htmlPreview?.grant('<p>one</p>');
      const second = direct.grant('<p>two</p>');
      const base = `http://127.0.0.1:${String(listening.port)}/html-preview/`;
      const responses = await Promise.all([fetch(`${base}${first}`), fetch(`${base}${second}`)]);

      expect(await Promise.all(responses.map((response) => response.text()))).toEqual([
        expect.stringContaining('<p>one</p>'),
        expect.stringContaining('<p>two</p>'),
      ]);
    } finally {
      await listening.close();
    }
  });
});
