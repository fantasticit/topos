import { readFile } from 'node:fs/promises';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ARTIFACT_CONTROL_METHODS } from '@topos/plugin-artifact/node';

import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';

import {
  openWorkspace,
  publishDelivered,
  withHost as platformWithHost,
} from '@host-test/support.js';

import {
  startOfficialPluginRuntimeFixture,
  type OfficialPluginRuntimeFixture,
} from '../fixtures/official-plugin-runtime.js';

let plugins: OfficialPluginRuntimeFixture;

beforeAll(async () => {
  plugins = await startOfficialPluginRuntimeFixture(new Set(['@topos/plugin-artifact']));
});

afterAll(async () => {
  await plugins?.dispose();
});

function withHost(run: (host: ToposHost) => Promise<void>): Promise<void> {
  return platformWithHost(run, {
    pluginCatalog: plugins.host.catalog,
    pluginContributions: plugins.host.registry,
  });
}

function ownerId(): string {
  const owner = plugins.host.catalog.find((entry) =>
    entry.manifest.declares.controls.includes('library.search'),
  );
  if (owner === undefined) {
    throw new Error('产物 control 未进入真实插件目录。');
  }
  return owner.manifest.id;
}

function call(host: ToposHost, method: string, params: Record<string, unknown> = {}) {
  return dispatchControl(host, {
    jsonrpc: '2.0',
    id: method,
    method: 'plugin.call',
    params: { pluginId: ownerId(), method, params },
  });
}

function legacyCall(host: ToposHost, method: string, params: Record<string, unknown> = {}) {
  return dispatchControl(host, {
    jsonrpc: '2.0',
    id: method,
    method,
    params,
  });
}

function outcomeOf(reply: Awaited<ReturnType<typeof dispatchControl>>): unknown {
  return 'result' in reply ? { result: reply.result } : { error: reply.error };
}

describe('产物插件控制面装配', () => {
  it('清单、激活目录与贡献注册表对同一组八个方法保持一致', () => {
    const owner = plugins.host.catalog.find((entry) => entry.manifest.id === ownerId());
    const registered = plugins.host.registry
      .list('control')
      .filter((entry) => entry.plugin.id === ownerId())
      .map((entry) => entry.id)
      .sort();

    expect(owner).toMatchObject({ state: 'active' });
    expect(owner?.manifest.declares.controls).toEqual(ARTIFACT_CONTROL_METHODS);
    expect(registered).toEqual([...ARTIFACT_CONTROL_METHODS].sort());
  });

  it('检索、解释、取回、缩略图与揭示失败均经 plugin.call 进入插件', async () => {
    await withHost(async (host) => {
      await openWorkspace(host, 'source');
      const html = await publishDelivered(host, 'source', 'report.html', {
        content: new TextEncoder().encode('<p>报告</p>'),
        mediaType: 'text/html',
      });

      const searched = await call(host, 'library.search');
      const all = await call(host, 'library.search-all', { limit: 1 });
      const explained = await call(host, 'library.explain', { id: html.id });
      const retrieved = await call(host, 'library.retrieve', { id: html.id });
      const thumbnail = await call(host, 'library.thumbnail', { id: html.id });
      const missingReveal = await call(host, 'library.reveal', { id: 'missing' });

      expect(searched).toMatchObject({ result: [{ id: html.id, delivered: true }] });
      expect(all).toMatchObject({ result: { total: 1, items: [{ workspaceId: 'source' }] } });
      expect(explained).toMatchObject({ result: { lookup: { kind: 'available' } } });
      expect(retrieved).toMatchObject({
        result: { name: 'report.html', htmlPreviewToken: expect.any(String) },
      });
      expect(thumbnail).toMatchObject({ result: { state: 'none' } });
      expect(missingReveal).toMatchObject({ error: { data: { code: 'LIBRARY_MISSING' } } });
    });
  });

  it('添加附件坚持原始字节，删除仅作用于交付目录文件', async () => {
    await withHost(async (host) => {
      await openWorkspace(host, 'source');
      await host.createWorkspace('target', 'target');
      const source = await publishDelivered(host, 'source', 'report.txt', {
        content: new TextEncoder().encode('原始内容'),
      });

      const attached = await call(host, 'library.attach', {
        workspaceId: 'source',
        id: source.id,
        targetWorkspaceId: 'target',
      });
      const deleted = await call(host, 'library.delete', {
        workspaceId: 'source',
        id: source.id,
        confirmed: true,
      });

      expect(attached).toMatchObject({ result: { path: 'uploads/report.txt' } });
      const target = await host.workspaceOf('target');
      expect(await readFile(`${target.scope.root}/uploads/report.txt`, 'utf8')).toBe('原始内容');
      expect(deleted).toMatchObject({ result: { deleted: true } });
      await expect(readFile(source.file)).rejects.toMatchObject({ code: 'ENOENT' });
    });
  });

  it('legacy library 路由与 plugin.call 对同一输入返回同一结果', async () => {
    await withHost(async (host) => {
      await openWorkspace(host, 'source');
      const artifact = await publishDelivered(host, 'source', 'same.txt');
      const params = { workspaceId: 'source', id: artifact.id };

      expect(
        outcomeOf(await legacyCall(host, 'library.search', { workspaceId: 'source' })),
      ).toEqual(outcomeOf(await call(host, 'library.search', { workspaceId: 'source' })));
      expect(outcomeOf(await legacyCall(host, 'library.explain', params))).toEqual(
        outcomeOf(await call(host, 'library.explain', params)),
      );
      expect(outcomeOf(await legacyCall(host, 'library.retrieve', params))).toEqual(
        outcomeOf(await call(host, 'library.retrieve', params)),
      );
    });
  });

  it('legacy library 路由与 plugin.call 保留相同结构化错误', async () => {
    await withHost(async (host) => {
      await openWorkspace(host, 'source');
      const params = { workspaceId: 'source', id: 'missing' };

      expect(outcomeOf(await legacyCall(host, 'library.retrieve', params))).toEqual(
        outcomeOf(await call(host, 'library.retrieve', params)),
      );
      expect(outcomeOf(await legacyCall(host, 'library.search-all', { limit: 0 }))).toEqual(
        outcomeOf(await call(host, 'library.search-all', { limit: 0 })),
      );
    });
  });
});
