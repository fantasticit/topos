import { mkdir, rename, symlink, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';
import {
  listWorkspaceDirectory,
  readWorkspacePreview,
  readWorkspacePreviewRevision,
} from '@/workspace-browser.js';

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

  it('读取普通文件，拒绝越界与软链并支持分块', async () => {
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
      await expect(readWorkspacePreviewRevision(root, '../outside')).rejects.toThrow();
      await expect(readWorkspacePreviewRevision(root, 'report-link')).rejects.toThrow();
      const first = await readWorkspacePreview(root, 'large.bin', 4);
      expect(Buffer.from(first.bytes, 'base64').toString()).toBe('1234');
      expect(first.nextOffset).toBe(4);
      await expect(listWorkspaceDirectory(root, 'src-link', 0)).rejects.toThrow();
    });
  });

  it('超过旧预览门槛的普通文件按块取回，不按总大小拒绝', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const root = (await host.workspaceOf('w1')).scope.root;
      const content = Buffer.alloc(9 * 1024 * 1024 + 7, 0x61);
      await writeFile(path.join(root, 'large.pptx'), content);
      const parts: Buffer[] = [];
      let offset = 0;
      for (let requestId = 0; requestId < 10; requestId += 1) {
        const response = await dispatchControl(host, {
          jsonrpc: '2.0',
          id: requestId,
          method: 'workspace.browser.read',
          params: { workspaceId: 'w1', path: 'large.pptx', offset },
        });
        if (!('result' in response)) {
          throw new Error(`分块读取失败：${JSON.stringify(response)}`);
        }
        const result = response.result as { bytes: string; nextOffset: number | null };
        parts.push(Buffer.from(result.bytes, 'base64'));
        if (result.nextOffset === null) {
          break;
        }
        offset = result.nextOffset;
      }
      const reconstructed = Buffer.concat(parts);
      expect(reconstructed.byteLength).toBe(content.byteLength);
      expect(reconstructed.equals(content)).toBe(true);
      expect(parts.length).toBeGreaterThan(1);
    });
  });

  it('文件原子替换后，控制面返回的新版本与重新读取的内容一致', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const root = (await host.workspaceOf('w1')).scope.root;
      await writeFile(path.join(root, 'report.md'), 'first');
      const request = (id: number, method: string, filePath: string) =>
        dispatchControl(host, {
          jsonrpc: '2.0',
          id,
          method,
          params: { workspaceId: 'w1', path: filePath },
        });

      const first = await request(10, 'workspace.browser.read', 'report.md');
      const before = await request(11, 'workspace.browser.revision', 'report.md');
      await writeFile(path.join(root, 'replacement.md'), 'later');
      await rename(path.join(root, 'replacement.md'), path.join(root, 'report.md'));
      const after = await request(12, 'workspace.browser.revision', 'report.md');
      const second = await request(13, 'workspace.browser.read', 'report.md');

      expect('result' in before).toBe(true);
      expect('result' in after).toBe(true);
      expect('result' in before ? before.result : null).not.toEqual(
        'result' in after ? after.result : null,
      );
      expect('result' in first ? (first.result as { bytes: string }).bytes : null).toBe(
        Buffer.from('first').toString('base64'),
      );
      expect('result' in second ? (second.result as { bytes: string }).bytes : null).toBe(
        Buffer.from('later').toString('base64'),
      );
      expect('result' in second ? (second.result as { revision: string }).revision : null).toBe(
        'result' in after ? after.result : null,
      );
    });
  });

  it('音视频文件按类型识别并能分块读取', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const root = (await host.workspaceOf('w1')).scope.root;
      await writeFile(path.join(root, 'recording.mp3'), 'audio data');
      await writeFile(path.join(root, 'demo.mp4'), 'video data');
      const audio = await readWorkspacePreview(root, 'recording.mp3', 4);
      const video = await readWorkspacePreview(root, 'demo.mp4', 4);
      expect(audio.mediaType).toBe('audio/mpeg');
      expect(video.mediaType).toBe('video/mp4');
      expect(Buffer.from(audio.bytes, 'base64').toString()).toBe('audi');
      expect(Buffer.from(video.bytes, 'base64').toString()).toBe('vide');
      expect(audio.nextOffset).toBe(4);
      expect(video.nextOffset).toBe(4);
    });
  });

  it('原地覆盖同样大小的文件并恢复修改时间后，版本仍然变化', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const root = (await host.workspaceOf('w1')).scope.root;
      const target = path.join(root, 'report.md');
      const fixed = new Date('2020-01-01T00:00:00.000Z');
      await writeFile(target, 'first');
      await utimes(target, fixed, fixed);
      const before = await readWorkspacePreviewRevision(root, 'report.md');

      await writeFile(target, 'later');
      await utimes(target, fixed, fixed);
      const after = await readWorkspacePreviewRevision(root, 'report.md');

      expect(after).not.toBe(before);
      expect(
        Buffer.from((await readWorkspacePreview(root, 'report.md')).bytes, 'base64').toString(),
      ).toBe('later');
    });
  });
});
