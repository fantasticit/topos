import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, it } from 'vitest';
import { dispatchControl } from '@/control.js';
import { withManagementHost } from '@test/plugin-management-support.js';
it('本机目录预览隐藏路径，文件摘要变化与跨连接候选不能安装', async () => {
  await withManagementHost(async (host, home) => {
    const directory = path.join(home, 'catalog');
    await mkdir(directory);
    const bytes = Buffer.from('待检查制品');
    await writeFile(path.join(directory, 'package.zip'), bytes);
    await writeFile(
      path.join(directory, 'topos-catalog.json'),
      JSON.stringify({
        schemaVersion: 1,
        entries: [
          {
            id: 'a',
            label: '示例插件甲',
            file: 'package.zip',
            sha256: createHash('sha256').update(bytes).digest('hex'),
          },
        ],
      }),
    );
    const signal = new AbortController();
    const call = (method: string, params = {}, owner = signal.signal) =>
      dispatchControl(host, { jsonrpc: '2.0', id: 1, method, params }, owner);
    const inspected = await call('plugin.catalog.inspect', { directory });
    expect(inspected).toHaveProperty('result.entries.0.id', 'a');
    expect(JSON.stringify(inspected)).not.toContain(directory);
    if (!('result' in inspected)) {
      throw new Error('目录未读取');
    }
    const { catalogId } = inspected.result as { catalogId: string };
    expect(
      await call(
        'plugin.catalog.preview-install',
        { catalogId, entryId: 'a' },
        new AbortController().signal,
      ),
    ).toHaveProperty('error.data.code', 'SNAPSHOT_UNAVAILABLE');
    await writeFile(path.join(directory, 'package.zip'), '来源变化');
    expect(
      await call('plugin.catalog.preview-install', { catalogId, entryId: 'a' }),
    ).toHaveProperty('error.data.code', 'CATALOG_CONTENT_CHANGED');
  });
});
