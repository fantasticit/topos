import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { ToposHost } from '@/host.js';
import { dispatchControl } from '@/control.js';
import {
  artifactControlRequest,
  artifactPluginContributions,
  installArtifactPluginCatalog,
  publishDelivered,
} from '../../fixtures/artifact-host.js';

it('跨工作区添加原始快照，同名附件不覆盖且不返回内容字节', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-attach-'));
  const previewBytes = '派生预览，不能作为任务附件';
  const contributions = await artifactPluginContributions();
  const previewPlugin = { id: 'fixture-preview', version: '1', generation: 1 };
  contributions.register(previewPlugin, 'preview-provider', 'fixture', {
    create: () => ({
      name: 'fixture',
      supports: (_mediaType: string, name: string) => name.endsWith('.docx'),
      generate: async (input: { write(bytes: Uint8Array): Promise<string> }) => ({
        resource: {
          locator: await input.write(new TextEncoder().encode(previewBytes)),
          mediaType: 'application/pdf',
        },
      }),
    }),
  });
  const host = new ToposHost({ home, homedir: home, env: {}, pluginContributions: contributions });
  installArtifactPluginCatalog(host);
  try {
    await host.createWorkspace('source', 'source');
    await host.createWorkspace('target', 'target');
    const published = await publishDelivered(host, 'source', '报告.docx', {
      mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });
    const preview = await dispatchControl(
      host,
      artifactControlRequest(0, 'library.retrieve', {
        workspaceId: 'source',
        id: published.id,
      }),
    );
    expect(preview).toMatchObject({
      result: { bytes: Buffer.from(previewBytes).toString('base64') },
    });
    const original = await dispatchControl(
      host,
      artifactControlRequest(2, 'library.retrieve', {
        workspaceId: 'source',
        id: published.id,
        original: true,
      }),
    );
    expect(original).toMatchObject({
      result: { bytes: Buffer.from('报告.docx 的内容').toString('base64') },
    });
    const first = await dispatchControl(
      host,
      artifactControlRequest(1, 'library.attach', {
        workspaceId: 'source',
        id: published.id,
        targetWorkspaceId: 'target',
      }),
    );
    const second = await dispatchControl(
      host,
      artifactControlRequest(1, 'library.attach', {
        workspaceId: 'source',
        id: published.id,
        targetWorkspaceId: 'target',
      }),
    );
    expect(first).toEqual({ jsonrpc: '2.0', id: 1, result: { path: 'uploads/报告.docx' } });
    expect(second).toEqual({ jsonrpc: '2.0', id: 1, result: { path: 'uploads/报告-2.docx' } });
    const workspace = await host.workspaceOf('target');
    expect(await readFile(path.join(workspace.scope.root, 'uploads/报告.docx'), 'utf8')).toBe(
      '报告.docx 的内容',
    );
    expect(await readFile(path.join(workspace.scope.root, 'uploads/报告-2.docx'), 'utf8')).toBe(
      '报告.docx 的内容',
    );
    await contributions.drain(previewPlugin);
    contributions.register(
      { id: 'fixture-failed-preview', version: '1', generation: 1 },
      'preview-provider',
      'fixture',
      {
        create: () => ({
          name: 'fixture-failed',
          supports: () => true,
          generate: async () => {
            throw new Error('conversion failed');
          },
        }),
      },
    );
    const failed = await dispatchControl(
      host,
      artifactControlRequest(3, 'library.retrieve', {
        workspaceId: 'source',
        id: published.id,
        offset: 0,
        length: 3 * 1024 * 1024,
      }),
    );
    expect(failed).toMatchObject({
      result: {
        bytes: Buffer.from('报告.docx 的内容').toString('base64'),
        previewFailed: true,
      },
    });
  } finally {
    host.dispose();
    await rm(home, { recursive: true, force: true });
  }
});
