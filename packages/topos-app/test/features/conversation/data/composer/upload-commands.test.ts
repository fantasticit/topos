import { MAX_CONTROL_MESSAGE_BYTES, UPLOAD_CHUNK_BYTES } from '@topos/core/protocol';
import { describe, expect, it, vi } from 'vitest';

import { uploadFile } from '@/features/conversation/data/composer/upload-commands.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

describe('浏览器文件分块上传', () => {
  it('读取并发送多块，控制面单条消息始终低于上限', async () => {
    const original = new Uint8Array(UPLOAD_CHUNK_BYTES * 2 + 7);
    original.fill(79);
    const file = new File([original], '项目资料包.zip');
    const received: Uint8Array[] = [];
    const call = vi.fn(async (method: string, params?: Record<string, unknown>) => {
      if (method === 'workspace.upload.begin') {
        return { uploadId: 'u1' };
      }
      if (method === 'workspace.upload.append') {
        expect(Buffer.byteLength(JSON.stringify({ method, params }))).toBeLessThan(
          MAX_CONTROL_MESSAGE_BYTES,
        );
        received.push(Buffer.from(params?.bytes as string, 'base64'));
        return { bytes: received.reduce((sum, chunk) => sum + chunk.byteLength, 0) };
      }
      if (method === 'workspace.upload.finish') {
        return { path: 'uploads/项目资料包.zip' };
      }
      throw new Error(`意外方法：${method}`);
    });

    const saved = await uploadFile({ call } as unknown as HostBridge, file, 'w1');

    expect(saved).toEqual({ path: 'uploads/项目资料包.zip' });
    expect(call.mock.calls.map(([method]) => method)).toEqual([
      'workspace.upload.begin',
      'workspace.upload.append',
      'workspace.upload.append',
      'workspace.upload.append',
      'workspace.upload.finish',
    ]);
    expect(Buffer.concat(received)).toEqual(Buffer.from(original));
  });

  it('分块传输失败时通知宿主丢弃临时文件，不提交半成品', async () => {
    const call = vi.fn(async (method: string) => {
      if (method === 'workspace.upload.begin') {
        return { uploadId: 'u2' };
      }
      if (method === 'workspace.upload.append') {
        throw new Error('连接已断开');
      }
      if (method === 'workspace.upload.abort') {
        return {};
      }
      throw new Error(`意外方法：${method}`);
    });

    await expect(
      uploadFile({ call } as unknown as HostBridge, new File(['内容'], '报告.zip'), 'w1'),
    ).rejects.toThrow('连接已断开');
    expect(call.mock.calls.map(([method]) => method)).toEqual([
      'workspace.upload.begin',
      'workspace.upload.append',
      'workspace.upload.abort',
    ]);
  });
});

it('只发布已经应答的字节，取消后清理暂存而不落盘', async () => {
  let confirmAppend: (value: unknown) => void = () => {};
  const append = new Promise<unknown>((resolve) => {
    confirmAppend = resolve;
  });
  const controller = new AbortController();
  const onProgress = vi.fn();
  let notifyStarted: () => void = () => {};
  const started = new Promise<void>((resolve) => {
    notifyStarted = resolve;
  });
  const call = vi.fn(async (method: string) => {
    if (method === 'workspace.upload.begin') {
      return { uploadId: 'u3' };
    }
    if (method === 'workspace.upload.append') {
      notifyStarted();
      return append;
    }
    if (method === 'workspace.upload.abort') {
      return {};
    }
    throw new Error(`意外方法：${method}`);
  });
  const result = uploadFile(
    { call } as unknown as HostBridge,
    new File(['材料'], '资料.txt'),
    'w1',
    { signal: controller.signal, onProgress },
  );
  await started;
  expect(onProgress).not.toHaveBeenCalled();
  controller.abort();
  confirmAppend({ bytes: 6 });
  await expect(result).resolves.toBeUndefined();
  expect(call.mock.calls.map(([method]) => method)).toEqual([
    'workspace.upload.begin',
    'workspace.upload.append',
    'workspace.upload.abort',
  ]);
});
