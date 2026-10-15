/**
 * 通用文件来源（U15，硬切 C3c）经真实宿主与真实 Artifact 插件：App 的同一份解码与调用代码
 * 从 `plugin.list` 读出来源、带着 owner 列举与取内容；另一个插件的 owner 取不到它的文件。
 */
import { describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';
import { openWorkspace } from '@host-test/support.js';
import { pluginCatalogRowsOf } from '@topos/app/plugin-catalog';
import { fileSourcesOf } from '@topos/app/file-source-model';
import { listFiles, readFile } from '@topos/app/file-sources';

import {
  ARTIFACT_PLUGIN_ID,
  publishDelivered,
  withArtifactHost,
} from '../../fixtures/artifact-host.js';

function bridgeOf(host: ToposHost) {
  let id = 0;
  return {
    async call(method: string, params?: Record<string, unknown>) {
      id += 1;
      const reply = await dispatchControl(host, {
        jsonrpc: '2.0',
        id,
        method,
        ...(params === undefined ? {} : { params }),
      });
      if ('error' in reply) {
        throw new Error(JSON.stringify(reply.error));
      }
      return 'result' in reply ? reply.result : undefined;
    },
  };
}

describe('通用文件来源经真实宿主', () => {
  it('目录登记来源，列举只交平台字段，取内容按 owner 路由；陌生 owner 取不到', async () => {
    await withArtifactHost(async (host) => {
      await openWorkspace(host);
      const published = await publishDelivered(host, 'w1', 'notes.md', {
        content: new TextEncoder().encode('# 笔记'),
        mediaType: 'text/markdown',
      });
      const bridge = bridgeOf(host);
      const sources = fileSourcesOf(pluginCatalogRowsOf(await bridge.call('plugin.list')));

      expect(sources.map((one) => [one.owner, one.title])).toEqual([
        [ARTIFACT_PLUGIN_ID, '我的文件'],
      ]);

      const page = await listFiles(bridge, sources, { sessionId: 's1', limit: 10 });
      expect(page.entries).toEqual([
        expect.objectContaining({ owner: ARTIFACT_PLUGIN_ID, id: published.id, name: 'notes.md' }),
      ]);
      expect(Object.keys(page.entries[0] ?? {})).not.toContain('digest');

      const content = await readFile(bridge, sources, {
        owner: ARTIFACT_PLUGIN_ID,
        id: published.id,
        workspaceId: 'w1',
      });
      expect(content?.mediaType).toBe('text/markdown');
      expect(
        await readFile(bridge, sources, { owner: '@fixture/other', id: published.id }),
      ).toBeUndefined();
    });
  });
});
