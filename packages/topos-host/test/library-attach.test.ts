import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { ToposHost } from '@/host.js';
import { dispatchControl } from '@/control.js';
import { publishDelivered } from '@/../test/support.js';
import {
  artifactControlRequest,
  artifactPluginContributions,
  installArtifactPluginCatalog,
} from '@/../test/artifact-control-fixture.js';

it('跨工作区添加原始快照，同名附件不覆盖且不返回内容字节', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-attach-'));
  const previewBytes = '派生预览，不能作为任务附件';
  const host = new ToposHost({
    home,
    homedir: home,
    env: {},
    officePreview: { convert: async () => new TextEncoder().encode(previewBytes) },
    pluginContributions: await artifactPluginContributions(),
  });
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
  } finally {
    host.dispose();
    await rm(home, { recursive: true, force: true });
  }
});
