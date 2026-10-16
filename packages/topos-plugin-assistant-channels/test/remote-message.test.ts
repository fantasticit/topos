import { describe, expect, it, vi } from 'vitest';

import { createRemoteMessageMaterializer } from '@/remote-message.js';
import type { Binding, InboxItem } from '@/types.js';

const binding: Binding = {
  id: 'binding',
  connectionId: 'connection',
  workspaceId: 'workspace',
  sessionId: 'session',
  sender: 'member',
  conversation: 'conversation',
  group: false,
};

function item(): InboxItem {
  return {
    id: 'input',
    connectionId: binding.connectionId,
    bindingId: binding.id,
    purpose: 'task',
    state: 'pending',
    message: {
      id: 'message',
      sender: binding.sender,
      conversation: binding.conversation,
      text: '分析附件',
      group: false,
      attachments: [
        { locator: 'blob:first', mediaType: 'text/plain', name: '报{告}|.txt' },
        { locator: 'blob:second', mediaType: 'image/png' },
      ],
    },
  };
}

describe('远程消息物化', () => {
  it('通过平台端口读取附件并生成已清洗的工作区文件引用', async () => {
    const readBlob = vi
      .fn<(locator: string) => Promise<Uint8Array>>()
      .mockResolvedValueOnce(Uint8Array.from([1, 2]))
      .mockResolvedValueOnce(Uint8Array.from([3]));
    const saveUpload = vi
      .fn<(workspaceId: string, name: string, contentBase64: string) => Promise<{ path: string }>>()
      .mockResolvedValueOnce({ path: 'uploads/报{告}|.txt' })
      .mockResolvedValueOnce({ path: 'uploads/附件-2' });
    const materializer = createRemoteMessageMaterializer({ readBlob, saveUpload });

    await expect(materializer.content(binding, item())).resolves.toBe(
      '分析附件\n\n@file{uploads/报告.txt|报告.txt}\n\n@file{uploads/附件-2|附件-2}',
    );
    expect(readBlob.mock.calls).toEqual([['blob:first'], ['blob:second']]);
    expect(saveUpload.mock.calls).toEqual([
      ['workspace', '报{告}|.txt', 'AQI='],
      ['workspace', '附件-2', 'Aw=='],
    ]);
  });

  it('正文为空而带系统说明时，物化出来的只有那条说明，且与正文分段', async () => {
    const materializer = createRemoteMessageMaterializer({
      readBlob: vi.fn(),
      saveUpload: vi.fn(),
    });
    const note = '（系统说明：NOTE）';
    const base = { ...item().message, attachments: [] };

    await expect(
      materializer.content(binding, {
        ...item(),
        message: { ...base, text: '', systemNote: note },
      }),
    ).resolves.toBe(note);
    await expect(
      materializer.content(binding, {
        ...item(),
        message: { ...base, text: '正文', systemNote: note },
      }),
    ).resolves.toBe(`正文\n\n${note}`);
  });

  it('用通道信封包装模型输入并包含当前收件目标', async () => {
    const materializer = createRemoteMessageMaterializer({
      readBlob: vi.fn(),
      saveUpload: vi.fn(),
    });

    const text = await materializer.input(binding, {
      ...item(),
      message: { ...item().message, text: '查询库存', attachments: [] },
    });

    expect(text).toContain('以下内容来自已绑定的外部消息');
    expect(text).toContain(`当前收件目标为 ${binding.id}`);
    expect(text).toContain('\n\n查询库存');
  });
});
