import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { SofficeConverter } from '@/converter.js';
import { DocumentRenderError } from '@/errors.js';
import type { LocateResult } from '@/locate.js';
import { decodePng } from '@/png.js';
import { createPdfRasterizer, type PdfRasterizer } from '@/rasterize.js';
import { createDocumentRenderer, type DocumentRendererOptions } from '@/renderer.js';

import { minimalPdf } from './support/fixtures.js';

let root = '';

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'topos-renderer-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const FOUND: LocateResult = { kind: 'found', executable: '/lo/soffice', source: 'standard' };
const THREE_PAGES = minimalPdf([
  [612, 792],
  [612, 792],
  [792, 612],
]);

interface Calls {
  locate: number;
  version: number;
  toPdf: number;
  rasterize: number;
}

function setup(patch: Partial<DocumentRendererOptions> & { versionOutput?: string | Error } = {}) {
  const calls: Calls = { locate: 0, version: 0, toPdf: 0, rasterize: 0 };
  const real = createPdfRasterizer();
  const rasterizer: PdfRasterizer = {
    countPages: (pdf) => real.countPages(pdf),
    rasterize: (pdf, request) => {
      calls.rasterize += 1;
      return real.rasterize(pdf, request);
    },
  };
  const converter: SofficeConverter = {
    version: async () => {
      calls.version += 1;
      if (patch.versionOutput instanceof Error) {
        throw patch.versionOutput;
      }
      return patch.versionOutput ?? 'LibreOffice 26.8.1.2 abc';
    },
    toPdf: async () => {
      calls.toPdf += 1;
      return THREE_PAGES;
    },
  };
  const renderer = createDocumentRenderer({
    cacheRoot: root,
    locate: async () => {
      calls.locate += 1;
      return FOUND;
    },
    createConverter: () => converter,
    rasterizer,
    ...patch,
  });
  return { renderer, calls };
}

describe('状态', () => {
  it('转换环境版本改变后不复用旧 PDF 缓存', async () => {
    const first = setup({ cacheRevision: 'old-font-environment' });
    await first.renderer.toPdf({ name: 'fixture.docx', bytes: new Uint8Array([1, 2, 3]) });
    const second = setup({ cacheRevision: 'system-fonts-v1' });
    await second.renderer.toPdf({ name: 'fixture.docx', bytes: new Uint8Array([1, 2, 3]) });
    expect(first.calls.toPdf).toBe(1);
    expect(second.calls.toPdf).toBe(1);
  });
  it('字体清单改变后，同一进程重新转换同一文档', async () => {
    let inventory = 'before-install';
    const { renderer, calls } = setup({
      cacheRevision: 'mac-system-fontconfig-v1',
      cacheEnvironmentSignature: async () => inventory,
    });
    const input = { name: 'fixture.docx', bytes: new Uint8Array([4, 5, 6]) };
    const before = await renderer.status();
    await renderer.toPdf(input);
    inventory = 'after-install';
    const after = await renderer.status();
    await renderer.toPdf(input);
    expect(before.available && after.available && before.cacheSignature).not.toBe(
      after.available ? after.cacheSignature : undefined,
    );
    expect(calls.toPdf).toBe(2);
  });
  it('找到且版本达标 → 可用，带版本与落点', async () => {
    expect(await setup().renderer.status()).toEqual({
      available: true,
      version: '26.8.1.2',
      executable: '/lo/soffice',
      cacheSignature: expect.stringMatching(/^[0-9a-f]{64}$/u),
    });
  });

  it('开发版达到最低版本时可用，状态保留原始版本号供配置页展示', async () => {
    const { renderer } = setup({
      versionOutput: 'LibreOfficeDev 26.8.0.0.alpha0 2c87e51eeaa2b413ff4ae097b2705eea1995d8e5',
    });
    expect(await renderer.status()).toEqual({
      available: true,
      version: '26.8.0.0.alpha0',
      executable: '/lo/soffice',
      cacheSignature: expect.stringMatching(/^[0-9a-f]{64}$/u),
    });
  });

  it('找到的是 OpenOffice 或 Collabora 时不把它当成可用的 LibreOffice', async () => {
    for (const versionOutput of ['Apache OpenOffice 4.1.17', 'Collabora Office 26.04.0.1']) {
      const status = await setup({ versionOutput }).renderer.status();
      expect(status.available ? 'available' : status.reason).toBe('cannot-run');
    }
  });

  it('四种不可用各自归档', async () => {
    const reasonOf = async (patch: Parameters<typeof setup>[0]) => {
      const status = await setup(patch).renderer.status();
      return status.available ? 'available' : status.reason;
    };
    expect(await reasonOf({ locate: async () => ({ kind: 'not-found' }) })).toBe('not-installed');
    expect(
      await reasonOf({ locate: async () => ({ kind: 'configured-invalid', path: '/x' }) }),
    ).toBe('configured-invalid');
    expect(await reasonOf({ versionOutput: 'LibreOffice 6.4.7.2 abc' })).toBe(
      'unsupported-version',
    );
    expect(await reasonOf({ versionOutput: new Error('沙箱不可用') })).toBe('cannot-run');
    expect(await reasonOf({ versionOutput: 'garbage' })).toBe('cannot-run');
  });

  it('TTL 内只探测一次；过期或 refresh 后重新探测（装完无需重启）', async () => {
    let clock = 0;
    const { renderer, calls } = setup({ now: () => clock, statusTtlMs: 1000 });
    await renderer.status();
    await renderer.status();
    expect(calls.locate).toBe(1);
    clock = 1000;
    await renderer.status();
    await expect.poll(() => calls.locate).toBe(2);
    renderer.refresh();
    await renderer.status();
    expect(calls.locate).toBe(3);
  });

  /**
   * **探测的输入变了，缓存里的结论就不作数**，不等 TTL。
   *
   * 后台服务启动时会预热一次探测；用户随后改了 LibreOffice 路径，30 秒内读到的若仍是
   * 预热那一次的结论，配置页与卡片就会说反话。
   */
  it('状态输入键变了：TTL 内也丢掉旧结论重新探测；没变则照旧复用', async () => {
    let key = 'a';
    const { renderer, calls } = setup({
      now: () => 0,
      statusTtlMs: 1000,
      statusInputKey: async () => key,
    });
    await renderer.status();
    await renderer.status();
    expect(calls.locate).toBe(1);
    key = 'b';
    await renderer.status();
    expect(calls.locate).toBe(2);
    await renderer.status();
    expect(calls.locate).toBe(2);
  });

  it('过期后先给旧值、后台刷新：刷新卡住时 status() 也不阻塞；只有首次才等待', async () => {
    let clock = 0;
    let release: () => void = () => undefined;
    let block = false;
    const { renderer, calls } = setup({
      now: () => clock,
      statusTtlMs: 1000,
      locate: async () => {
        calls.locate += 1;
        if (block) {
          await new Promise<void>((resolve) => {
            release = resolve;
          });
          return { kind: 'not-found' };
        }
        return FOUND;
      },
    });
    expect((await renderer.status()).available).toBe(true);
    block = true;
    clock = 5000;
    // 后台刷新卡在探测上；两次过期调用都立刻拿到旧值，且只起一次刷新。
    expect((await renderer.status()).available).toBe(true);
    expect((await renderer.status()).available).toBe(true);
    expect(calls.locate).toBe(2);
    release();
    await expect.poll(async () => (await renderer.status()).available).toBe(false);
  });
});

describe('toPdf', () => {
  it('开发版版本号相同但构建哈希不同时不复用旧 PDF', async () => {
    const input = { name: 'a.docx', bytes: new Uint8Array([7, 7, 7]) };
    const first = setup({ versionOutput: `LibreOfficeDev 26.8.0.0.alpha0 ${'a'.repeat(40)}` });
    await first.renderer.toPdf(input);

    const second = setup({ versionOutput: `LibreOfficeDev 26.8.0.0.alpha0 ${'b'.repeat(40)}` });
    await second.renderer.toPdf(input);
    expect(second.calls.toPdf).toBe(1);
  });

  it('同一份源字节只转换一次（跨调用方共享的那份缓存）', async () => {
    const { renderer, calls } = setup();
    const bytes = new Uint8Array([7, 7, 7]);
    await renderer.toPdf({ name: 'a.docx', bytes });
    await renderer.toPdf({ name: 'renamed.docx', bytes });

    expect(calls.toPdf).toBe(1);
  });

  it('PDF 原样返回，不起转换器；认不出的格式抛 unsupported-format', async () => {
    const { renderer, calls } = setup();
    expect(await renderer.toPdf({ name: 'x.bin', bytes: THREE_PAGES })).toBe(THREE_PAGES);
    expect(calls.toPdf).toBe(0);
    const error = await renderer
      .toPdf({ name: 'x.txt', bytes: new Uint8Array([1]) })
      .catch((e: unknown) => e);
    expect((error as DocumentRenderError).code).toBe('unsupported-format');
  });

  it('不可用时抛 unavailable，消息就是状态那句话', async () => {
    const { renderer } = setup({ locate: async () => ({ kind: 'not-found' }) });
    const status = await renderer.status();
    const error = await renderer
      .toPdf({ name: 'a.docx', bytes: new Uint8Array([1]) })
      .catch((e: unknown) => e);

    expect((error as DocumentRenderError).code).toBe('unavailable');
    expect((error as Error).message).toBe(status.available ? '' : status.message);
  });
});

describe('render', () => {
  it('页图落在 <cacheRoot>/<pdf 摘要>/<长边>/page-<n>.png，读得回、尺寸如实', async () => {
    const { renderer } = setup();
    const result = await renderer.render({
      name: 'deck.pptx',
      bytes: new Uint8Array([1]),
      maxPages: 20,
      longEdge: 400,
    });

    expect(result.totalPages).toBe(3);
    expect(result.pages.map((page) => page.page)).toEqual([1, 2, 3]);
    for (const page of result.pages) {
      expect(path.relative(root, page.path).split(path.sep)).toEqual([
        expect.stringMatching(/^[0-9a-f]{64}$/u),
        '400',
        `page-${String(page.page)}.png`,
      ]);
      const decoded = decodePng(new Uint8Array(await readFile(page.path)));
      expect([decoded?.width, decoded?.height]).toEqual([page.width, page.height]);
    }
  });

  it('第二次要同样的页命中缓存，不再光栅化；新页只补渲染缺的那几页', async () => {
    const { renderer, calls } = setup();
    const request = { name: 'a.pdf', bytes: THREE_PAGES, maxPages: 20, longEdge: 300, pages: [1] };
    await renderer.render(request);
    await renderer.render(request);
    expect(calls.rasterize).toBe(1);
    const more = await renderer.render({ ...request, pages: [1, 2] });
    expect(calls.rasterize).toBe(2);
    expect(more.pages.map((page) => page.page)).toEqual([1, 2]);
  });

  it('超过上限的页数只渲染前 maxPages 页，总页数如实', async () => {
    const result = await setup().renderer.render({
      name: 'a.pdf',
      bytes: THREE_PAGES,
      maxPages: 2,
      longEdge: 200,
    });
    expect(result.totalPages).toBe(3);
    expect(result.pages.map((page) => page.page)).toEqual([1, 2]);
  });

  it('长边越界时夹到 [64, 2048]', async () => {
    const result = await setup().renderer.render({
      name: 'a.pdf',
      bytes: THREE_PAGES,
      maxPages: 1,
      longEdge: 99_999,
    });
    expect(Math.max(result.pages[0]?.width ?? 0, result.pages[0]?.height ?? 0)).toBe(2048);
  });

  it('缓存超上限时回收最久没用的条目，刚用过的保留', async () => {
    // 时钟拨到一小时之后：先前写下的条目都已过了「最近 10 分钟」的保护期。
    const { renderer } = setup({ maxCacheBytes: 1, now: () => Date.now() + 60 * 60 * 1000 });
    const first = await renderer.render({
      name: 'a.pdf',
      bytes: minimalPdf([[100, 100]]),
      maxPages: 1,
      longEdge: 100,
    });
    const second = await renderer.render({
      name: 'b.pdf',
      bytes: minimalPdf([[200, 100]]),
      maxPages: 1,
      longEdge: 100,
    });

    expect(existsSync(first.pages[0]?.path ?? '')).toBe(false);
    expect(existsSync(second.pages[0]?.path ?? '')).toBe(true);
  });

  it('最近 10 分钟内写过的条目即使超上限也不回收（可能正被另一次渲染读着）', async () => {
    const { renderer } = setup({ maxCacheBytes: 1 });
    const first = await renderer.render({
      name: 'a.pdf',
      bytes: minimalPdf([[100, 100]]),
      maxPages: 1,
      longEdge: 100,
    });
    await renderer.render({
      name: 'b.pdf',
      bytes: minimalPdf([[200, 100]]),
      maxPages: 1,
      longEdge: 100,
    });

    expect(existsSync(first.pages[0]?.path ?? '')).toBe(true);
  });

  it('peekPdf 只看缓存：没转过答 undefined，转过之后答那份 PDF，且不再起转换', async () => {
    const { renderer, calls } = setup();
    const input = { name: 'a.docx', bytes: new Uint8Array([9]) };
    expect(await renderer.peekPdf(input)).toBeUndefined();
    await renderer.toPdf(input);
    expect(await renderer.peekPdf(input)).toEqual(THREE_PAGES);
    expect(calls.toPdf).toBe(1);
  });
});
