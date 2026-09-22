import { mkdir, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';
import { listWorkspaceDirectory, readWorkspacePreview } from '@/workspace-browser.js';

import { openWorkspace, withHost } from './support.js';

describe('工作区文件浏览', () => {
  it('控制面把根目录和文件读取接到当前工作区', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const root = (await host.workspaceOf('w1')).scope.root;
      await writeFile(path.join(root, 'hello.txt'), 'hello');
      const listed = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'workspace.browser.list',
        params: { workspaceId: 'w1', path: '', offset: 0 },
      });
      expect(JSON.stringify(listed)).toContain('hello.txt');
      const read = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 2,
        method: 'workspace.browser.read',
        params: { workspaceId: 'w1', path: 'hello.txt' },
      });
      expect(JSON.stringify(read)).toContain(Buffer.from('hello').toString('base64'));
    });
  });

  it('按层列出工作区全部类型，分页后没有静默缺失', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const root = (await host.workspaceOf('w1')).scope.root;
      await mkdir(path.join(root, 'src'), { recursive: true });
      await writeFile(path.join(root, '.env'), 'SECRET=1');
      await writeFile(path.join(root, 'a.txt'), 'a');
      await writeFile(path.join(root, 'src', 'nested.txt'), 'nested');
      await symlink('src', path.join(root, 'src-link'));

      const first = await listWorkspaceDirectory(root, '', 0, 2);
      const second = await listWorkspaceDirectory(root, '', first.nextOffset ?? 0, 2);
      const rows = [...first.entries, ...second.entries];
      expect(rows.map((row) => [row.path, row.kind])).toEqual([
        ['src', 'directory'],
        ['.env', 'file'],
        ['a.txt', 'file'],
        ['src-link', 'link'],
      ]);
      expect(second.nextOffset).toBeNull();
      expect((await listWorkspaceDirectory(root, 'src', 0)).entries[0]?.path).toBe(
        'src/nested.txt',
      );
    });
  });

  it('读取普通文件，拒绝越界、软链与过大的预览', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const root = (await host.workspaceOf('w1')).scope.root;
      await writeFile(path.join(root, 'report.md'), '# 标题');
      await writeFile(path.join(root, 'large.bin'), '12345');
      await symlink('report.md', path.join(root, 'report-link'));

      const preview = await readWorkspacePreview(root, 'report.md');
      expect(preview.mediaType).toBe('text/markdown');
      expect(Buffer.from(preview.bytes, 'base64').toString()).toBe('# 标题');
      await expect(readWorkspacePreview(root, '../outside')).rejects.toThrow();
      await expect(readWorkspacePreview(root, 'report-link')).rejects.toThrow();
      await expect(readWorkspacePreview(root, 'large.bin', 4)).rejects.toThrow();
      await expect(listWorkspaceDirectory(root, 'src-link', 0)).rejects.toThrow();
    });
  });
});
