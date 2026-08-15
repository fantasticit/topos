import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { PREVIEW_SEAM, createProcessContext } from '@/composition';
import { createTextExcerptProvider } from '@/preview';
import type { PreviewProvider } from '@/preview';

import { dropHome, makeHome } from './support';

/**
 * **Wire**：预览接缝真的被装进了组合根。
 *
 * 在此之前它是一段没有任何生产路径会走到的代码——既没有服务定义，
 * 上下文上也没挂。那种状态下"降级形态是可用状态"这句设计只在单测里成立：
 * 没有装配点，宿主接一个提供方都无从下手。
 *
 * 它挂**进程层**，判据与沙箱接缝一字不差：提供方声明的是"这个部署认识哪些格式"，
 * 那是主机事实，换一个工作区不需要换它；而它取内容用的对象库本来就是进程级的
 * （跨工作区去重正是靠这一点）。挂在工作区层，每个工作区都要为同一个对象库
 * 各造一份接缝实例。
 */
let home = '';

beforeEach(async () => {
  home = await makeHome('composition-preview');
});

afterEach(async () => {
  await dropHome(home);
});

/** 一个只认自造媒体类型的提供方。**宿主实现的样子**，核心不认识它处理的是什么。 */
function stubProvider(): PreviewProvider {
  return {
    name: 'stub',
    supports: (mediaType) => mediaType === 'application/x-topos-test',
    generate: async (input) => ({ pages: input.bytes, excerpt: '来自提供方' }),
  };
}

describe('组合根/进程层：预览接缝', () => {
  it('进程上下文上挂着预览接缝，且经服务定义解析出来的是同一个实例', () => {
    const context = createProcessContext({ home });

    expect(context.registry.services.resolve(PREVIEW_SEAM)).toBe(context.preview);

    context.dispose();
  });

  it('缺省不接任何提供方——降级形态是可用状态，不是缺陷', async () => {
    const context = createProcessContext({ home });

    expect(context.preview.providers).toEqual([]);

    context.dispose();
  });

  it('宿主注入的提供方按登记顺序生效，核心一个格式都不认识', () => {
    const context = createProcessContext({
      home,
      previewProviders: [stubProvider(), createTextExcerptProvider()],
    });

    expect(context.preview.providers).toEqual(['stub', 'text-excerpt']);

    context.dispose();
  });

  it('接缝接的是进程级对象库：提供方按定位符真的取得到内容', async () => {
    const context = createProcessContext({ home, previewProviders: [createTextExcerptProvider()] });
    const stored = await context.blobs.put(new TextEncoder().encode('第一行\n第二行'));

    const outcome = await context.preview.preview({
      id: 'a1',
      workspaceId: 'w1',
      origin: { sessionId: 's1', runId: 'r1', via: 'publish' },
      name: 'note.txt',
      labels: [],
      kind: 'document',
      mediaType: 'text/plain',
      bytes: 12,
      digest: stored.locator,
      locator: stored.locator,
      createdAt: 1,
    });

    expect(outcome.preview?.excerpt).toBe('第一行\n第二行');
    context.dispose();
  });

  it('dispose 之后服务定义解析不出来——注册残留就是泄漏的起点', () => {
    const context = createProcessContext({ home });
    context.dispose();

    expect(() => context.registry.services.resolve(PREVIEW_SEAM)).toThrow();
  });
});
