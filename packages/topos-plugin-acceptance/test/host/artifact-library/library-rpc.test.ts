/**
 * 资料库控制面经真实宿主 `plugin.call` 的契约（硬切 C3a 自宿主包 `control-rpc` /
 * `html-preview` / `assets-locks` 三份用例拆出：它们要真实资料库插件，宿主包不再依赖它）。
 */
import { describe, expect, it } from 'vitest';

import { artifactLibraryFor } from '@topos/plugin-artifact';

import { dispatchControl } from '@/control.js';

import { openWorkspace } from '@host-test/support.js';

import {
  artifactControlRequest,
  publishDelivered,
  withArtifactHost,
} from '../../fixtures/artifact-host.js';

describe('资料库 RPC', () => {
  it('library.search 列出可用项，retrieve 成功返回无 URL 载荷', async () => {
    await withArtifactHost(async (host) => {
      await openWorkspace(host);
      const published = await publishDelivered(host, 'w1', 'keep.bin', {
        content: new Uint8Array([1, 2, 3]),
      });
      const search = await dispatchControl(host, artifactControlRequest(1, 'library.search'));
      const retrieve = await dispatchControl(
        host,
        artifactControlRequest(2, 'library.retrieve', { id: published.id }),
      );
      expect([
        'result' in search && Array.isArray(search.result) && search.result.length > 0,
        'result' in search &&
          Array.isArray(search.result) &&
          search.result.some((row: { runId?: string }) => row.runId === 'r1'),
        'result' in retrieve && !JSON.stringify(retrieve.result).includes('http'),
      ]).toEqual([true, true, true]);
    });
  });

  it('library.search-all 带着 kind 只回该类型', async () => {
    await withArtifactHost(async (host) => {
      await openWorkspace(host);
      await publishDelivered(host, 'w1', 'notes.md', {
        content: new TextEncoder().encode('# n'),
      });
      await publishDelivered(host, 'w1', 'chart.png', {
        content: new Uint8Array([1, 2, 3, 4]),
        mediaType: 'image/png',
      });
      const filtered = await dispatchControl(
        host,
        artifactControlRequest(1, 'library.search-all', { kind: 'image' }),
      );
      const page =
        'result' in filtered ? (filtered.result as { items: { name?: string }[] }) : undefined;
      expect(page?.items.map((row) => row.name)).toEqual(['chart.png']);
    });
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

describe('资料库契约', () => {
  it('library.explain 对已清理 vs 从未存在给出两种结局；retrieve 契约无 URL 字段', async () => {
    await withArtifactHost(async (host) => {
      await openWorkspace(host);
      const missing = await dispatchControl(
        host,
        artifactControlRequest(1, 'library.explain', { id: 'never-id' }),
      );
      expect(missing).toMatchObject({ result: { lookup: { kind: 'missing' } } });
      const workspace = await host.workspaceOf('w1');
      const origin = { sessionId: 's1', runId: 'r1', via: 'publish' as const };
      await artifactLibraryFor(workspace).publish({
        name: 'keep.bin',
        origin,
        content: new Uint8Array([1, 2, 3]),
      });
      const artifact = await artifactLibraryFor(workspace).publish({
        name: 'old.bin',
        origin,
        content: new Uint8Array([9, 9, 9]),
      });
      await artifactLibraryFor(workspace).sweep({
        now: Date.now() + 10,
        policy: { maxAgeMs: 1, supersededMaxAgeMs: 1, maxCount: 1, maxBytes: 4 },
      });
      const cleaned = await dispatchControl(
        host,
        artifactControlRequest(2, 'library.explain', { id: artifact.id }),
      );
      expect(cleaned).toMatchObject({ result: { lookup: { kind: 'cleaned' } } });
      const retrieve = await dispatchControl(
        host,
        artifactControlRequest(3, 'library.retrieve', { id: artifact.id }),
      );
      expect(retrieve).toMatchObject({ error: { data: { code: 'LIBRARY_CLEANED' } } });
    });
  });
});
