import { rm } from 'node:fs/promises';

import { createPluginContributionRegistry } from '@topos/plugin-runtime';
import { expect, it } from 'vitest';

import { ToposHost } from '@/host.js';
import { disposeTestHost, tempHome } from '@/../test/support.js';

it('文件预览使用已启用插件的提供方，停用后回退原件', async () => {
  const home = await tempHome();
  const registry = createPluginContributionRegistry();
  const plugin = { id: 'preview-fixture', version: '1', generation: 1 };
  registry.register({ id: 'a-broken', version: '1', generation: 1 }, 'preview-provider', 'broken', {
    create: () => {
      throw new Error('broken provider');
    },
  });
  registry.register(plugin, 'preview-provider', 'fixture', {
    create: () => ({
      name: 'fixture',
      supports: (_mediaType: string, name: string) => name.endsWith('.fixture'),
      generate: async (input: {
        read(): Promise<Uint8Array>;
        write(bytes: Uint8Array): Promise<string>;
      }) => {
        const original = await input.read();
        const locator = await input.write(
          new TextEncoder().encode(`preview:${new TextDecoder().decode(original)}`),
        );
        return { resource: { locator, mediaType: 'text/plain' } };
      },
    }),
  });
  const host = new ToposHost({ home, pluginContributions: registry });
  try {
    const bytes = new TextEncoder().encode('original-content');
    const stored = await host.process.blobs.put(bytes);
    const subject = {
      kind: 'document',
      mediaType: 'application/zip',
      name: 'report.fixture',
      bytes: stored.bytes,
      digest: 'a'.repeat(64),
      locator: stored.locator,
    };
    const active = await host.process.preview.preview(subject);
    expect(active.preview?.resource?.mediaType).toBe('text/plain');
    expect(await host.process.blobs.get(active.preview!.resource!.locator)).toEqual(
      new TextEncoder().encode('preview:original-content'),
    );
    const unmatched = await host.process.preview.preview({ ...subject, name: 'report.other' });
    expect(unmatched.degraded).toBe('provider-failed');
    expect(unmatched.preview).toBeUndefined();
    await registry.drain(plugin);
    const disabled = await host.process.preview.preview(subject);
    expect(disabled.preview?.resource).toBeUndefined();
  } finally {
    await disposeTestHost(host, home);
    await rm(home, { recursive: true, force: true });
  }
});

it('提供方工厂抛出空值也记录为处理失败', async () => {
  const home = await tempHome();
  const registry = createPluginContributionRegistry();
  registry.register({ id: 'broken', version: '1', generation: 1 }, 'preview-provider', 'broken', {
    create: () => {
      throw undefined;
    },
  });
  const host = new ToposHost({ home, pluginContributions: registry });
  try {
    const stored = await host.process.blobs.put(new TextEncoder().encode('original'));
    const outcome = await host.process.preview.preview({
      kind: 'document',
      mediaType: 'application/zip',
      name: 'report.fixture',
      bytes: stored.bytes,
      digest: 'a'.repeat(64),
      locator: stored.locator,
    });
    expect(outcome.degraded).toBe('provider-failed');
  } finally {
    await disposeTestHost(host, home);
    await rm(home, { recursive: true, force: true });
  }
});
