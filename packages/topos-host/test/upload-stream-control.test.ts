import { createHash } from 'node:crypto';
import { readFile, readdir, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { MAX_CONTROL_MESSAGE_BYTES, UPLOAD_CHUNK_BYTES } from '@topos/core/protocol';
import { describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';

import { openWorkspace, withHost } from './support.js';

describe('分块上传经真实控制面落进工作区', () => {
  it('并发开始上传仍最多保留十六个临时会话', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const replies = await Promise.all(
        Array.from({ length: 17 }, (_, index) =>
          dispatchControl(host, {
            jsonrpc: '2.0',
            id: index + 1,
            method: 'workspace.upload.begin',
            params: { workspaceId: 'w1', name: `并发-${String(index)}.txt`, size: 1 },
          }),
        ),
      );
      const opened = replies.filter((reply) => 'result' in reply);
      expect(opened).toHaveLength(16);
      expect(replies.filter((reply) => 'error' in reply)).toHaveLength(1);
      await Promise.all(
        opened.map((reply, index) =>
          dispatchControl(host, {
            jsonrpc: '2.0',
            id: index + 18,
            method: 'workspace.upload.abort',
            params: { uploadId: (reply as { result: { uploadId: string } }).result.uploadId },
          }),
        ),
      );
    });
  });

  it('多块内容合并成一份可引用的文件', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const workspace = await host.workspaceOf('w1');
      const begin = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'workspace.upload.begin',
        params: { workspaceId: 'w1', name: '资料包.zip', size: Buffer.byteLength('前半段后半段') },
      });
      expect('result' in begin).toBe(true);
      const uploadId = (begin as { result: { uploadId: string } }).result.uploadId;

      for (const [index, part] of ['前半段', '后半段'].entries()) {
        const append = await dispatchControl(host, {
          jsonrpc: '2.0',
          id: index + 2,
          method: 'workspace.upload.append',
          params: { uploadId, index, bytes: Buffer.from(part).toString('base64') },
        });
        expect('result' in append).toBe(true);
      }

      const finish = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 4,
        method: 'workspace.upload.finish',
        params: { uploadId },
      });
      expect('result' in finish).toBe(true);
      const saved = (finish as { result: { path: string } }).result.path;
      expect(saved).toBe('uploads/资料包.zip');
      expect(await readFile(path.join(workspace.scope.root, saved), 'utf8')).toBe('前半段后半段');
    });
  });

  it('超过旧上限的文件分块传入后仍逐字节一致', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const workspace = await host.workspaceOf('w1');
      const original = Buffer.alloc(25 * 1024 * 1024 + 7);
      for (let offset = 0; offset < original.length; offset += 1) {
        original[offset] = offset % 251;
      }
      const begin = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 10,
        method: 'workspace.upload.begin',
        params: { workspaceId: 'w1', name: '大文件.zip', size: original.byteLength },
      });
      expect('result' in begin).toBe(true);
      const uploadId = (begin as { result: { uploadId: string } }).result.uploadId;

      let index = 0;
      for (let offset = 0; offset < original.length; offset += UPLOAD_CHUNK_BYTES) {
        const bytes = original.subarray(offset, offset + UPLOAD_CHUNK_BYTES).toString('base64');
        const request = {
          jsonrpc: '2.0',
          id: index + 11,
          method: 'workspace.upload.append',
          params: { uploadId, index, bytes },
        };
        expect(Buffer.byteLength(JSON.stringify(request))).toBeLessThan(MAX_CONTROL_MESSAGE_BYTES);
        expect('result' in (await dispatchControl(host, request))).toBe(true);
        index += 1;
      }
      const finish = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 99,
        method: 'workspace.upload.finish',
        params: { uploadId },
      });
      expect('result' in finish).toBe(true);
      const saved = (finish as { result: { path: string; bytes: number } }).result;
      expect(saved.bytes).toBe(original.byteLength);
      const landed = await readFile(path.join(workspace.scope.root, saved.path));
      expect(landed.byteLength).toBe(original.byteLength);
      expect(createHash('sha256').update(landed).digest('hex')).toBe(
        createHash('sha256').update(original).digest('hex'),
      );
    });
  });

  it('缺少分块时拒绝完成，工作区中没有半成品文件', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const workspace = await host.workspaceOf('w1');
      const before = new Set(await readdir(os.tmpdir()));
      const begin = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'workspace.upload.begin',
        params: { workspaceId: 'w1', name: '未完成.zip', size: 8 },
      });
      expect('result' in begin).toBe(true);
      const uploadId = (begin as { result: { uploadId: string } }).result.uploadId;
      const staged = (await readdir(os.tmpdir())).filter(
        (name) => name.startsWith('topos-attachment-') && !before.has(name),
      );
      expect(staged).toHaveLength(1);
      expect(
        'result' in
          (await dispatchControl(host, {
            jsonrpc: '2.0',
            id: 2,
            method: 'workspace.upload.append',
            params: { uploadId, index: 0, bytes: Buffer.from('abc').toString('base64') },
          })),
      ).toBe(true);

      const finish = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 3,
        method: 'workspace.upload.finish',
        params: { uploadId },
      });
      expect('error' in finish).toBe(true);
      await expect(
        readFile(path.join(workspace.scope.root, 'uploads/未完成.zip')),
      ).rejects.toThrow();
      await expect(stat(path.join(os.tmpdir(), staged[0]!))).rejects.toThrow();
    });
  });
});
