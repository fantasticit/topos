/**
 * 预览接缝（`topos-artifacts` design D9，tasks 7.1 / 7.2）。
 *
 * 一条贯穿本文件的口径：**没有提供方是一个可用状态，不是缺陷。** 因此接缝的返回值
 * 在结构上就没有失败分支——降级形态（类型、名称、大小）永远有值，提供方产出的摘要
 * 只是"多出来的那一份"。若这里能报错，界面就必须为"预览挂了"单独写一条路径，
 * 而那条路径上除了一句道歉什么都显示不出来——名称和大小明明一直都在。
 */
import { describe, expect, it } from 'vitest';

import { createPreviewSeam } from '@/preview';
import type { PreviewProvider, PreviewSubject } from '@/preview';

/**
 * 要被预览的那一件东西。**用本地端口 `PreviewSubject` 而不是 `Artifact`**：
 * 交付面已经搬进 `@topos/plugin-artifact`，而预览这一块刻意不认识它——
 * `dependency-audit.test.ts` 断言 `src/preview/**` 一个非相对 import 都没有。
 */
const artifact = (overrides: Partial<PreviewSubject> = {}): PreviewSubject => ({
  name: 'report.pdf',
  kind: 'document',
  mediaType: 'application/pdf',
  bytes: 2_400_000,
  digest: 'd'.repeat(64),
  locator: 'a'.repeat(64),
  ...overrides,
});

const provider = (overrides: Partial<PreviewProvider> = {}): PreviewProvider => ({
  name: 'fake',
  supports: () => true,
  generate: async () => ({ excerpt: '摘要' }),
  ...overrides,
});

describe('无匹配提供方时降级', () => {
  it('一个提供方都没有时不报错，给出类型、名称与大小', async () => {
    const seam = createPreviewSeam();

    const outcome = await seam.preview(artifact());

    expect(outcome.descriptor).toEqual({
      kind: 'document',
      mediaType: 'application/pdf',
      name: 'report.pdf',
      bytes: 2_400_000,
    });
    expect(outcome.preview).toBeUndefined();
    expect(outcome.degraded).toBe('no-provider');
  });

  it('有提供方但都声明处理不了这个媒体类型时，同样是降级而不是失败', async () => {
    const seam = createPreviewSeam({
      providers: [provider({ supports: (type) => type === 'image/png' })],
    });

    const outcome = await seam.preview(artifact());

    expect(outcome.degraded).toBe('no-provider');
    expect(outcome.provider).toBeUndefined();
    expect(outcome.descriptor.name).toBe('report.pdf');
  });

  it('认不出类型的产物也有降级形态：other 是一档正常取值，不是错误', async () => {
    const seam = createPreviewSeam();

    const outcome = await seam.preview(
      artifact({ kind: 'other', mediaType: 'application/octet-stream', name: '奇怪的东西.qqq' }),
    );

    expect(outcome.descriptor.kind).toBe('other');
    expect(outcome.descriptor.name).toBe('奇怪的东西.qqq');
  });
});

describe('提供方出问题时仍然降级', () => {
  it('生成时抛异常不会穿到调用方：降级形态照给，原因如实标出来', async () => {
    const seam = createPreviewSeam({
      providers: [
        provider({
          generate: async () => {
            throw new Error('渲染器炸了');
          },
        }),
      ],
    });

    const outcome = await seam.preview(artifact());

    expect(outcome.degraded).toBe('provider-failed');
    expect(outcome.provider).toBe('fake');
    expect(outcome.descriptor.bytes).toBe(2_400_000);
  });

  it('supports 自己抛异常时跳过它，不牵连其余提供方', async () => {
    const seam = createPreviewSeam({
      providers: [
        provider({
          name: '坏的',
          supports: () => {
            throw new Error('判定炸了');
          },
        }),
        provider({ name: '好的', generate: async () => ({ excerpt: '好的摘要' }) }),
      ],
    });

    const outcome = await seam.preview(artifact());

    expect(outcome.provider).toBe('好的');
    expect(outcome.preview?.excerpt).toBe('好的摘要');
  });

  it('提供方什么都没产出时判降级：一份空摘要对界面等同于没有提供方', async () => {
    const seam = createPreviewSeam({ providers: [provider({ generate: async () => ({}) })] });

    const outcome = await seam.preview(artifact());

    expect(outcome.degraded).toBe('provider-empty');
    expect(outcome.preview).toBeUndefined();
  });

  it('形状不对的字段被逐项剔掉：空字符串、非数字都当作"没产出"', async () => {
    const seam = createPreviewSeam({
      providers: [
        provider({
          generate: async () =>
            ({
              thumbnail: '',
              excerpt: '',
              pages: Number.NaN,
            }) as never,
        }),
      ],
    });

    const outcome = await seam.preview(artifact());

    expect(outcome.degraded).toBe('provider-empty');
  });

  it('提供方返回的不是对象时按空处理，而不是把它原样塞给界面', async () => {
    const seam = createPreviewSeam({
      providers: [provider({ generate: async () => null as unknown as Record<string, never> })],
    });

    const outcome = await seam.preview(artifact());

    expect(outcome.degraded).toBe('provider-empty');
  });
});

describe('提供方的选取与输入', () => {
  it('把文件名交给提供方，允许它识别媒体类型被误标的文件', async () => {
    const seam = createPreviewSeam({
      providers: [
        provider({
          supports: (_mediaType, name?: string) => name?.endsWith('.pptx') === true,
        }),
      ],
    });

    const outcome = await seam.preview(
      artifact({ mediaType: 'application/octet-stream', name: 'deck.pptx' }),
    );

    expect(outcome.provider).toBe('fake');
    expect(outcome.preview?.excerpt).toBe('摘要');
  });

  it('提供方可把派生内容写回对象库，并只返回不透明资源定位符', async () => {
    const writes: Uint8Array[] = [];
    const seam = createPreviewSeam({
      blobs: {
        get: async () => new Uint8Array(),
        put: async (content) => {
          writes.push(content);
          return { locator: 'preview-pdf', bytes: content.byteLength };
        },
      },
      providers: [
        provider({
          generate: async (input) => ({
            resource: {
              locator: await input.write(new TextEncoder().encode('pdf')),
              mediaType: 'application/pdf',
            },
          }),
        }),
      ],
    });

    const outcome = await seam.preview(artifact());

    expect(writes).toHaveLength(1);
    expect(outcome.preview?.resource).toEqual({
      locator: 'preview-pdf',
      mediaType: 'application/pdf',
    });
  });

  it('按登记顺序取第一个声明支持的，不去比谁"更合适"', async () => {
    const seam = createPreviewSeam({
      providers: [
        provider({ name: '第一个', generate: async () => ({ excerpt: '一' }) }),
        provider({ name: '第二个', generate: async () => ({ excerpt: '二' }) }),
      ],
    });

    const outcome = await seam.preview(artifact());

    expect(outcome.provider).toBe('第一个');
    expect(outcome.preview).toEqual({ excerpt: '一' });
  });

  it('内容按需取而不是预读：提供方不调 read，对象库就一次都不会被碰', async () => {
    const reads: string[] = [];
    const seam = createPreviewSeam({
      blobs: {
        get: async (locator) => {
          reads.push(locator);
          return new Uint8Array();
        },
      },
      providers: [provider({ generate: async () => ({ pages: 3 }) })],
    });

    const outcome = await seam.preview(artifact());

    expect(reads).toEqual([]);
    expect(outcome.preview).toEqual({ pages: 3 });
  });

  it('提供方要内容时，取的是这份产物的定位符', async () => {
    const seen: string[] = [];
    const seam = createPreviewSeam({
      blobs: {
        get: async (locator) => {
          seen.push(locator);
          return new TextEncoder().encode('内容');
        },
      },
      providers: [
        provider({
          generate: async (input) => ({ excerpt: new TextDecoder().decode(await input.read()) }),
        }),
      ],
    });

    const outcome = await seam.preview(artifact({ locator: 'b'.repeat(64) }));

    expect(seen).toEqual(['b'.repeat(64)]);
    expect(outcome.preview?.excerpt).toBe('内容');
  });

  it('没装对象库时 read 会被拒绝，于是提供方失败并降级——而不是拿到一份空内容', async () => {
    const seam = createPreviewSeam({
      providers: [
        provider({
          generate: async (input) => ({ excerpt: String((await input.read()).byteLength) }),
        }),
      ],
    });

    const outcome = await seam.preview(artifact());

    expect(outcome.degraded).toBe('provider-failed');
    expect(outcome.preview).toBeUndefined();
  });

  it('登记表可读：宿主能看出这套装配里到底接了哪些提供方', () => {
    const seam = createPreviewSeam({
      providers: [provider({ name: 'a' }), provider({ name: 'b' })],
    });

    expect(seam.providers).toEqual(['a', 'b']);
  });
});
