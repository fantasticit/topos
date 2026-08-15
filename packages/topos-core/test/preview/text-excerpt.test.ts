/**
 * 文本摘录：核心自带的**唯一**一个提供方（design D9，tasks 7.3）。
 *
 * 它之所以能留在核心里，只有一个理由：**取前若干行不需要格式知识**。
 * 一旦它开始认识 Markdown 的标题、JSON 的结构或 CSV 的表头，D9 那条
 * "核心不认识任何具体格式"就作废了——所以这里的断言也钉住"它什么都不认识"。
 */
import { describe, expect, it } from 'vitest';

import type { Artifact } from '@/artifact';
import { createPreviewSeam, createTextExcerptProvider, isTextualMediaType } from '@/preview';

const artifact = (overrides: Partial<Artifact> = {}): Artifact => ({
  id: 'art-1',
  workspaceId: 'ws-1',
  origin: { sessionId: 's-1', runId: 'r-1', via: 'publish' },
  name: 'notes.txt',
  labels: [],
  kind: 'document',
  mediaType: 'text/plain',
  bytes: 10,
  digest: 'd'.repeat(64),
  locator: 'a'.repeat(64),
  createdAt: 1,
  ...overrides,
});

/** 只认一个定位符的对象库替身。存储行为不是本文件要测的东西。 */
function blobsOf(content: string) {
  return {
    get: async (): Promise<Uint8Array> => new TextEncoder().encode(content),
    stat: async (): Promise<undefined> => undefined,
  };
}

async function excerptOf(content: string, maxLines?: number): Promise<string | undefined> {
  const seam = createPreviewSeam({
    blobs: blobsOf(content),
    providers: [createTextExcerptProvider(maxLines === undefined ? {} : { maxLines })],
  });
  return (await seam.preview(artifact())).preview?.excerpt;
}

describe('取前若干行', () => {
  it('长文只留前若干行，条数由装配决定', async () => {
    const content = Array.from({ length: 50 }, (_, index) => `第 ${index + 1} 行`).join('\n');

    const excerpt = await excerptOf(content, 3);

    expect(excerpt?.split('\n')).toEqual(['第 1 行', '第 2 行', '第 3 行']);
  });

  it('短文原样给出，不补也不裁', async () => {
    expect(await excerptOf('只有一行')).toBe('只有一行');
  });

  it('Windows 换行同样按行切，不会把 \\r 留在行尾当成内容', async () => {
    const excerpt = await excerptOf('一\r\n二\r\n三', 2);

    expect(excerpt).toBe('一\n二');
  });

  it('超长的单行按字符数截断：一行几兆的日志不该整份灌进界面', async () => {
    const seam = createPreviewSeam({
      blobs: blobsOf('x'.repeat(5000)),
      providers: [createTextExcerptProvider({ maxChars: 100 })],
    });

    const excerpt = (await seam.preview(artifact())).preview?.excerpt;

    expect(excerpt?.length).toBe(100);
  });

  it('空文件不产出摘要，于是接缝判降级——空摘要与没摘要对界面是一回事', async () => {
    const seam = createPreviewSeam({
      blobs: blobsOf(''),
      providers: [createTextExcerptProvider()],
    });

    const outcome = await seam.preview(artifact());

    expect(outcome.preview).toBeUndefined();
    expect(outcome.degraded).toBe('provider-empty');
  });

  it('非正的行数 / 字符数在装配时就被拒绝，而不是退化成"一行都不取"', () => {
    expect(() => createTextExcerptProvider({ maxLines: 0 })).toThrow();
    expect(() => createTextExcerptProvider({ maxChars: -1 })).toThrow();
  });
});

describe('它认得的只有"是不是文本"', () => {
  it('text/* 一律算文本，包括本包压根没见过的子类型', () => {
    expect(isTextualMediaType('text/plain')).toBe(true);
    expect(isTextualMediaType('text/x-never-heard-of')).toBe(true);
    expect(isTextualMediaType('text/csv; charset=utf-8')).toBe(true);
  });

  it('几种以文本落盘的 application/* 也算，逐个点名而不是靠猜', () => {
    expect(isTextualMediaType('application/json')).toBe(true);
    expect(isTextualMediaType('application/yaml')).toBe(true);
    expect(isTextualMediaType('application/x-ndjson')).toBe(true);
  });

  it('二进制一律不算——包括看着像文本的 svg：它是图像，摘它的源码没有意义', () => {
    expect(isTextualMediaType('application/pdf')).toBe(false);
    expect(isTextualMediaType('image/png')).toBe(false);
    expect(isTextualMediaType('image/svg+xml')).toBe(false);
    expect(isTextualMediaType('application/octet-stream')).toBe(false);
  });

  it('二进制产物落到它手里时它自己让开，接缝随即降级', async () => {
    const seam = createPreviewSeam({
      blobs: blobsOf('%PDF-1.7'),
      providers: [createTextExcerptProvider()],
    });

    const outcome = await seam.preview(artifact({ mediaType: 'application/pdf' }));

    expect(outcome.degraded).toBe('no-provider');
    expect(outcome.descriptor.mediaType).toBe('application/pdf');
  });

  it('它不认识任何格式的结构：Markdown 的标题、JSON 的字段一律按行原样留着', async () => {
    const excerpt = await excerptOf('# 标题\n{"a":1}\n| 表 |', 3);

    expect(excerpt).toBe('# 标题\n{"a":1}\n| 表 |');
  });
});
