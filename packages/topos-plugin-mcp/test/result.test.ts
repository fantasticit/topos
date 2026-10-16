import { describe, expect, it } from 'vitest';

import type { BlobLocator, BlobStore } from '@topos/core';
import { untrustedContentNote } from '@topos/core/extension';

import { McpResultLimitError, McpResultSafetyError, mcpToolResult } from '@/result';

function recordingBlobs(writes: Uint8Array[]): BlobStore {
  return {
    put: async (content) => {
      writes.push(content);
      return { locator: 'a'.repeat(64) as BlobLocator, bytes: content.byteLength };
    },
    get: async () => new Uint8Array(),
    stat: async () => undefined,
  };
}

describe('MCP 工具结果转换', () => {
  it('只有附件时不加外部内容前缀，也不额外造文本块', async () => {
    const result = await mcpToolResult(
      { content: [{ type: 'image', mimeType: 'image/png', data: 'AQID' }] },
      recordingBlobs([]),
    );

    expect(result.output.includes(untrustedContentNote())).toBe(false);
    expect(result.output.split('\n')).toHaveLength(1);
    expect(result.attachments).toHaveLength(1);
  });

  it('文本结果（含服务器报错的文本）以外部内容前缀开头', async () => {
    const ok = await mcpToolResult(
      { content: [{ type: 'text', text: '正文' }] },
      recordingBlobs([]),
    );
    const failed = await mcpToolResult(
      { isError: true, content: [{ type: 'text', text: '失败' }] },
      recordingBlobs([]),
    );

    expect(ok.output.split('\n\n')).toEqual([untrustedContentNote(), '正文']);
    expect(failed.output.split('\n\n')).toEqual([untrustedContentNote(), '失败']);
  });

  it('按原顺序保留正文、稳定结构化数据、资源链接与二进制附件', async () => {
    const writes: Uint8Array[] = [];
    const result = await mcpToolResult(
      {
        content: [
          { type: 'text', text: '第一段' },
          { type: 'resource_link', uri: 'https://localhost/item', name: '记录' },
          { type: 'image', mimeType: 'image/png', data: 'AQID' },
        ],
        structuredContent: { z: 1, a: { d: 2, b: 3 } },
      },
      recordingBlobs(writes),
    );

    expect(result.ok).toBe(true);
    // 有文本块时以 core 的外部内容前缀开头，单独成段；其后是原样的正文。
    expect(result.output.split('\n')).toEqual([
      untrustedContentNote(),
      '',
      '第一段',
      '[资源链接] 记录 <https://localhost/item>',
      '[附件] image/png locator=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      '[结构化数据] {"a":{"b":3,"d":2},"z":1}',
    ]);
    expect(result.attachments).toEqual([
      {
        locator: 'a'.repeat(64),
        mediaType: 'image/png',
        bytes: 3,
      },
    ]);
    expect([...(writes[0] ?? [])]).toEqual([1, 2, 3]);
  });

  it('服务器错误不伪装为成功，文本资源、二进制资源和未来块都不丢失', async () => {
    const writes: Uint8Array[] = [];
    const result = await mcpToolResult(
      {
        isError: true,
        content: [
          { type: 'resource', resource: { uri: 'memory://note', text: '正文' } },
          {
            type: 'resource',
            resource: {
              uri: 'memory://payload',
              mimeType: 'application/octet-stream',
              blob: 'AQI=',
            },
          },
          { type: 'audio', mimeType: 'audio/wav', data: 'AwQ=' },
          { type: 'future-block', payload: { answer: 42 } },
        ],
      },
      recordingBlobs(writes),
    );

    expect(result.ok).toBe(false);
    expect(result.code).toBe('external-tool-failed');
    expect(result.output).toContain('[文本资源] memory://note\n正文');
    expect(result.output).toContain('[未知内容:future-block]');
    expect(result.attachments).toHaveLength(2);
    expect(writes.map((content) => [...content])).toEqual([
      [1, 2],
      [3, 4],
    ]);
  });

  it('正文、结构化数据与附件元数据统一经过秘密遮罩', async () => {
    const result = await mcpToolResult(
      {
        content: [
          { type: 'text', text: 'token=secret-token' },
          {
            type: 'resource',
            resource: {
              uri: 'memory://secret-token',
              mimeType: 'application/secret-token',
              blob: 'AQI=',
            },
          },
        ],
        structuredContent: { credential: 'secret-token' },
      },
      recordingBlobs([]),
      { redact: (text) => text.replaceAll('secret-token', '[已遮罩]') },
    );

    expect(JSON.stringify(result)).not.toContain('secret-token');
    expect(result.output).toContain('[已遮罩]');
    expect(result.attachments?.[0]).toMatchObject({
      name: 'memory://[已遮罩]',
      mediaType: 'application/[已遮罩]',
    });
  });

  it('二进制附件含配置秘密字节时在写入前拒绝', async () => {
    const writes: Uint8Array[] = [];
    const secret = new TextEncoder().encode('secret-token');

    await expect(
      mcpToolResult(
        {
          content: [
            {
              type: 'image',
              mimeType: 'image/png',
              data: Buffer.from(secret).toString('base64'),
            },
          ],
        },
        recordingBlobs(writes),
        { containsSecretBytes: (bytes) => Buffer.from(bytes).includes('secret-token') },
      ),
    ).rejects.toBeInstanceOf(McpResultSafetyError);
    expect(writes).toEqual([]);
  });

  it('声明为文本的二进制资源按正文遮罩，不写入 BlobStore', async () => {
    const writes: Uint8Array[] = [];
    const result = await mcpToolResult(
      {
        content: [
          {
            type: 'resource',
            resource: {
              uri: 'memory://note',
              mimeType: 'text/plain',
              blob: Buffer.from('secret-token', 'utf8').toString('base64'),
            },
          },
        ],
      },
      recordingBlobs(writes),
      { redact: (text) => text.replaceAll('secret-token', '[已遮罩]') },
    );

    expect(result.output).toContain('[文本资源] memory://note\n[已遮罩]');
    expect(result.attachments).toBeUndefined();
    expect(writes).toEqual([]);
  });

  it('遮罩放大正文导致总量超限时不留下孤儿 Blob', async () => {
    const writes: Uint8Array[] = [];

    await expect(
      mcpToolResult(
        {
          content: [
            { type: 'image', mimeType: 'image/png', data: 'AQI=' },
            { type: 'text', text: 'x x x' },
          ],
        },
        recordingBlobs(writes),
        {
          redact: (text) => text.replaceAll('x', '[已遮罩]'),
          limits: {
            textBlockBytes: 64,
            totalTextBytes: 110,
            attachmentBytes: 64,
            totalAttachmentBytes: 64,
          },
        },
      ),
    ).rejects.toBeInstanceOf(McpResultLimitError);
    expect(writes).toEqual([]);
  });

  it.each([
    ['单块正文', { content: [{ type: 'text', text: '12345' }] }, { textBlockBytes: 4 }],
    ['结构化数据', { structuredContent: { value: '12345' } }, { textBlockBytes: 8 }],
    [
      '单个附件',
      { content: [{ type: 'image', mimeType: 'image/png', data: 'AQID' }] },
      { attachmentBytes: 2 },
    ],
    [
      '附件累计',
      {
        content: [
          { type: 'image', mimeType: 'image/png', data: 'AQI=' },
          { type: 'audio', mimeType: 'audio/wav', data: 'AwQ=' },
        ],
      },
      { attachmentBytes: 3, totalAttachmentBytes: 3 },
    ],
    [
      '正文累计',
      {
        content: [
          { type: 'text', text: '1234' },
          { type: 'image', mimeType: 'image/png', data: 'AQI=' },
          { type: 'text', text: '5678' },
        ],
      },
      { textBlockBytes: 8, totalTextBytes: 8 },
    ],
  ])('%s 超过限制时在写入 BlobStore 前拒绝', async (_label, raw, limits) => {
    const writes: Uint8Array[] = [];

    await expect(
      mcpToolResult(raw, recordingBlobs(writes), {
        limits: {
          textBlockBytes: 64,
          totalTextBytes: 128,
          attachmentBytes: 64,
          totalAttachmentBytes: 128,
          ...limits,
        },
      }),
    ).rejects.toBeInstanceOf(McpResultLimitError);
    expect(writes).toEqual([]);
  });
});
