/**
 * 历史图的内联：总量预算从新往旧取；只认文件头吻合、不超单张上限的 PNG / JPEG / WebP；
 * 工具结果与用户消息同一条判据；取不到的对象跳过。
 */
import { describe, expect, it } from 'vitest';

import { resolveInlineMedia } from '@/loop/inline-media';
import type { SessionEvent } from '@/session/types';
import type { BlobStore } from '@/store/types';
import { MAX_READ_IMAGE_BYTES } from '@/tools/image-read';

import { messagesOf } from '../model/support';

const PNG_HEAD = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function png(size: number): Uint8Array {
  const bytes = new Uint8Array(size);
  bytes.set(PNG_HEAD);
  return bytes;
}

function storeOf(objects: Record<string, Uint8Array>): BlobStore {
  return {
    get: async (locator: string) => {
      const found = objects[locator];
      if (found === undefined) {
        throw new Error('BLOB_NOT_FOUND');
      }
      return found;
    },
  } as unknown as BlobStore;
}

function readResult(callId: string, locator: string, mediaType = 'image/png'): SessionEvent[] {
  return [
    { type: 'assistant.message', toolCalls: [{ callId, name: 'Read' }] },
    {
      type: 'tool.result',
      callId,
      name: 'Read',
      output: callId,
      attachments: [{ locator, mediaType, modelVisible: true }],
    },
  ];
}

const HISTORY: SessionEvent[] = [
  { type: 'user.message', text: '看图' },
  ...readResult('c1', 'old'),
  ...readResult('c2', 'mid'),
  ...readResult('c3', 'new'),
];

describe('历史图内联', () => {
  it('从新往旧取，超出总量预算的旧图不内联', async () => {
    const store = storeOf({ old: png(400), mid: png(400), new: png(400) });

    const media = await resolveInlineMedia(messagesOf(HISTORY), store, { budgetBytes: 900 });

    expect(Object.keys(media).sort()).toEqual(['mid', 'new']);
  });

  it('同一份日志、同一预算，结果相同（可从日志与配置重建）', async () => {
    const store = storeOf({ old: png(400), mid: png(400), new: png(400) });

    const first = await resolveInlineMedia(messagesOf(HISTORY), store, { budgetBytes: 900 });
    const second = await resolveInlineMedia(messagesOf(HISTORY), store, { budgetBytes: 900 });

    expect(second).toEqual(first);
  });

  it('首个请求包含用户附件，后续请求优先内联本轮新读到的图片', async () => {
    const store = storeOf({ first: png(400), second: png(400), third: png(400), read: png(500) });
    const user: SessionEvent = {
      type: 'user.message',
      text: '查看附件和另一张工作区图片',
      attachments: ['first', 'second', 'third'].map((locator) => ({
        locator,
        mediaType: 'image/png',
      })),
    };
    const options = { budgetBytes: 1_600 };

    const first = await resolveInlineMedia(messagesOf([user]), store, options);
    const later = await resolveInlineMedia(
      messagesOf([user, ...readResult('c1', 'read')]),
      store,
      options,
    );

    expect(Object.keys(first).sort()).toEqual(['first', 'second', 'third']);
    expect(Object.keys(later).sort()).toEqual(['read', 'second', 'third']);
  });

  it('取不到的对象跳过，不抛', async () => {
    const media = await resolveInlineMedia(messagesOf(HISTORY), storeOf({ new: png(10) }));

    expect(Object.keys(media)).toEqual(['new']);
  });

  it('文件头不吻合、GIF、超单张上限的一律不内联——用户消息的图同一条判据', async () => {
    const gif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);
    const store = storeOf({
      fake: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]),
      gif,
      huge: png(MAX_READ_IMAGE_BYTES + 1),
      ok: png(16),
    });
    const history: SessionEvent[] = [
      {
        type: 'user.message',
        text: '看这几张',
        attachments: [
          { locator: 'fake', mediaType: 'image/png' },
          { locator: 'gif', mediaType: 'image/gif' },
          { locator: 'huge', mediaType: 'image/png' },
          { locator: 'ok', mediaType: 'image/png' },
        ],
      },
    ];

    const media = await resolveInlineMedia(messagesOf(history), store);

    expect(Object.keys(media)).toEqual(['ok']);
  });
});
