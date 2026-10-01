import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, expect, it } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
let server: ViteDevServer;
let browser: Browser;
let baseUrl: string;

beforeAll(async () => {
  server = await createServer({
    root,
    configFile: false,
    plugins: [
      react(),
      {
        name: 'html-preview-fixture',
        configureServer(current) {
          current.middlewares.use('/html-preview/browser-token', (_request, response) => {
            response.setHeader('Content-Type', 'text/html; charset=utf-8');
            response.setHeader(
              'Content-Security-Policy',
              "default-src 'none'; script-src 'unsafe-inline'; connect-src 'none'; form-action 'none'",
            );
            response.end(
              '<p data-hosted-script="pending">hosted</p><script>document.querySelector("[data-hosted-script]").dataset.hostedScript="executed";parent.document.body.dataset.escaped="hosted"</script>',
            );
          });
        },
      },
    ],
    resolve: { alias: { '@': path.join(root, 'src') } },
    server: { host: '127.0.0.1', port: 0 },
  });
  await server.listen();
  baseUrl = server.resolvedUrls?.local[0] ?? '';
  browser = await chromium.launch({
    ...(process.env['TOPOS_BROWSER_CHANNEL'] === undefined
      ? {}
      : { channel: process.env['TOPOS_BROWSER_CHANNEL'] }),
  });
});

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

async function resizeHtmlPreviewHeight(page: Page): Promise<void> {
  await page.locator('[data-html-preview] iframe').evaluate((frame) => {
    const viewport = frame.parentElement!.parentElement!;
    viewport.style.minHeight = `${viewport.clientHeight + 80}px`;
  });
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
}

async function htmlPreviewFits(page: Page): Promise<boolean> {
  const fixedWidth = await page
    .frameLocator('iframe[title="HTML 预览"]')
    .locator('[data-fixed-canvas], article')
    .evaluate((element) => (element as HTMLElement).offsetWidth);
  return page.locator('iframe[title="HTML 预览"]').evaluate((element, width) => {
    const frame = element as HTMLIFrameElement;
    const viewport = frame.parentElement?.parentElement;
    if (!viewport) {
      return false;
    }
    const visualWidth = (width * frame.getBoundingClientRect().width) / frame.clientWidth;
    return visualWidth <= viewport.clientWidth + 1;
  }, fixedWidth);
}

async function verticalSizesAcrossFrames(page: Page, selector: string): Promise<number[]> {
  return page.locator(selector).evaluate(async (element) => {
    const heights: number[] = [];
    for (let frame = 0; frame < 30; frame += 1) {
      await new Promise(requestAnimationFrame);
      heights.push(element.getBoundingClientRect().height);
    }
    return heights;
  });
}

async function expectPreviewFillsContainer(
  page: Page,
  preview: string,
  container: string,
): Promise<void> {
  const [inner, outer] = await Promise.all([
    page.locator(preview).boundingBox(),
    page.locator(container).boundingBox(),
  ]);
  expect(inner).not.toBeNull();
  expect(outer).not.toBeNull();
  const insets = [
    inner!.x - outer!.x,
    inner!.y - outer!.y,
    outer!.x + outer!.width - (inner!.x + inner!.width),
    outer!.y + outer!.height - (inner!.y + inner!.height),
  ];
  expect(Math.max(...insets.map(Math.abs))).toBeLessThanOrEqual(1);
}

async function expectHtmlPreviewToolbarCentered(page: Page): Promise<void> {
  const [preview, toolbar] = await Promise.all([
    page.locator('[data-html-preview]').boundingBox(),
    page.getByRole('radiogroup', { name: '预览尺寸' }).boundingBox(),
  ]);
  expect(preview).not.toBeNull();
  expect(toolbar).not.toBeNull();
  const previewCenter = preview!.x + preview!.width / 2;
  const toolbarCenter = toolbar!.x + toolbar!.width / 2;
  expect(Math.abs(previewCenter - toolbarCenter)).toBeLessThanOrEqual(1);
}

it('富内容在宽窄屏中单独滚动，图片实际加载并支持点击预览', async () => {
  for (const width of [1440, 640]) {
    const page = await browser.newPage({ viewport: { width, height: 950 } });
    page.setDefaultTimeout(5000);
    try {
      await page.route('**/wiki-image.svg', (route) =>
        route.fulfill({
          contentType: 'image/svg+xml',
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="720" height="260"><rect width="720" height="260" fill="white"/></svg>',
        }),
      );
      await page.goto(`${baseUrl}test/rich-content.html`, { timeout: 15000 });
      const code = page.locator('[data-streamdown="code-block-body"]');
      await code.waitFor();
      // 高亮器的 Suspense 会替换初始代码节点，滚动与读取必须作用于同一实例。
      await expect
        .poll(() =>
          code.evaluate((node) => {
            node.scrollLeft = 200;
            return node.scrollLeft;
          }),
        )
        .toBeGreaterThan(0);
      const table = page.locator('[data-streamdown="table-wrapper"]');
      expect((await page.locator('article td').nth(1).boundingBox())!.width).toBeGreaterThanOrEqual(
        150,
      );
      await table.evaluate((node) => {
        node.scrollLeft = 150;
      });
      expect(await table.evaluate((node) => node.scrollLeft)).toBeGreaterThan(0);
      expect(
        await page.locator('article').evaluate((node) => node.scrollWidth - node.clientWidth),
      ).toBeLessThanOrEqual(1);
      const images = page.locator('article img');
      await images.first().scrollIntoViewIfNeeded();
      await page.waitForFunction(
        () =>
          [...document.querySelectorAll('article img')].length === 2 &&
          [...document.querySelectorAll<HTMLImageElement>('article img')].every(
            (img) => img.complete && img.naturalWidth > 0,
          ),
      );
      await images.first().click();
      await page.locator('[data-image-lightbox]').waitFor();
      await page.locator('[data-image-lightbox]').focus();
      await page.keyboard.press('Escape');
      await page.locator('[data-image-lightbox]').waitFor({ state: 'detached' });
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
      ).toBeLessThanOrEqual(1);
    } finally {
      await page.close();
    }
  }
});

it('资料库操作垂直居中，点击图片打开预览，HTML 在 iframe 渲染', async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
  page.setDefaultTimeout(5000);
  try {
    await page.goto(`${baseUrl}test/rich-content.html?surface=library`, { timeout: 15000 });
    const reveal = page.locator('[data-library-reveal="0"]');
    await reveal.waitFor();
    const first = await reveal.boundingBox();
    const more = await page.getByRole('button', { name: '文件操作：picture.svg' }).boundingBox();
    expect(Math.abs(first!.y + first!.height / 2 - more!.y - more!.height / 2)).toBeLessThan(1);
    await page.locator('[data-library-id="0"]').click();
    await page.locator('[data-preview-overlay] img').click();
    await page.locator('[data-image-lightbox]').waitFor();
    await page.locator('[data-image-lightbox]').focus();
    await page.keyboard.press('Escape');
    await page.locator('[data-image-lightbox]').waitFor({ state: 'detached' });
    await page.locator('[data-library-id="1"]').click();
    const frame = page.frameLocator('iframe[title="HTML 预览"]');
    await frame.locator('h1').waitFor();
    expect(
      await frame.locator('h1').evaluate((node) => node.getBoundingClientRect().height),
    ).toBeGreaterThan(30);
    expect(await page.locator('body').getAttribute('data-escaped')).toBeNull();
  } finally {
    await page.close();
  }
});

it('HTML 文件预览的独立文档隐藏滚动条，长内容仍可滚动', async () => {
  const page = await browser.newPage({ viewport: { width: 1200, height: 700 } });
  try {
    await page.goto(`${baseUrl}test/rich-content.html?surface=library`, { timeout: 15000 });
    await page.locator('[data-library-id="1"]').click();
    const document = page.frameLocator('iframe[title="HTML 预览"]').locator('html');
    await document.waitFor();
    const state = await document.evaluate((root) => {
      const nested = root.ownerDocument.createElement('div');
      nested.style.cssText = 'width:120px;height:80px;overflow:auto';
      const content = root.ownerDocument.createElement('div');
      content.style.height = '240px';
      nested.append(content);
      root.ownerDocument.body.append(nested);
      nested.scrollTop = 60;
      return {
        rootWidth: getComputedStyle(root).scrollbarWidth,
        rootDisplay: getComputedStyle(root, '::-webkit-scrollbar').display,
        nestedWidth: getComputedStyle(nested).scrollbarWidth,
        nestedDisplay: getComputedStyle(nested, '::-webkit-scrollbar').display,
        moved: nested.scrollTop === 60,
      };
    });
    expect(state).toEqual({
      rootWidth: 'none',
      rootDisplay: 'none',
      nestedWidth: 'none',
      nestedDisplay: 'none',
      moved: true,
    });
    const override = await document.locator('.scrollbar-override').evaluate((node) => {
      node.scrollTop = 60;
      return {
        width: getComputedStyle(node).scrollbarWidth,
        display: getComputedStyle(node, '::-webkit-scrollbar').display,
        moved: node.scrollTop === 60,
      };
    });
    expect(override.width).toBe('none');
    expect(override.moved).toBe(true);
    const stylesheetOverride = await document.locator('.stylesheet-override').evaluate((node) => {
      node.scrollTop = 60;
      return { width: getComputedStyle(node).scrollbarWidth, moved: node.scrollTop === 60 };
    });
    expect(stylesheetOverride).toEqual({ width: 'none', moved: true });
  } finally {
    await page.close();
  }
});

it('工作区与权限在附件右侧的输入框操作栏内，窄屏仍可用', async () => {
  for (const width of [1000, 400]) {
    const page = await browser.newPage({ viewport: { width, height: 750 } });
    try {
      await page.goto(`${baseUrl}test/rich-content.html?surface=composer`, { timeout: 15000 });
      const send = page.locator('[data-composer-send="send"]');
      await send.waitFor();
      const left = page.locator('[data-composer-tools="left"]');
      const footer = page.locator('[data-composer-footer]');
      expect(await footer.isVisible()).toBe(true);
      expect(await footer.evaluate((node) => node.parentElement?.dataset.composerTools)).toBe(
        'left',
      );
      expect(
        await left.evaluate((node) => {
          const attachment = node.querySelector('[data-composer-attach]');
          const context = node.querySelector('[data-composer-footer]');
          if (attachment === null || context === null) {
            return false;
          }
          return Boolean(
            attachment.compareDocumentPosition(context) & Node.DOCUMENT_POSITION_FOLLOWING,
          );
        }),
      ).toBe(true);
      expect(await left.locator('[data-workspace-pick]').isVisible()).toBe(true);
      expect(await left.locator('[data-permission-pick]').isVisible()).toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
      expect(await page.getByRole('button', { name: '上传附件', exact: true }).isVisible()).toBe(
        true,
      );
      const [chooser] = await Promise.all([
        page.waitForEvent('filechooser'),
        page.getByRole('button', { name: '上传附件', exact: true }).click(),
      ]);
      await chooser.setFiles({
        name: 'direct.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('direct'),
      });
      await page.locator('[data-mention-id="uploads/direct.txt"]').waitFor();
      await page.getByRole('button', { name: '添加', exact: true }).click();
      await page
        .locator('[data-plus-menu="true"]')
        .getByRole('button', { name: '上传附件', exact: true })
        .waitFor();
      const [menuChooser] = await Promise.all([
        page.waitForEvent('filechooser'),
        page
          .locator('[data-plus-menu="true"]')
          .getByRole('button', { name: '上传附件', exact: true })
          .click(),
      ]);
      await menuChooser.setFiles({
        name: 'sample.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('content'),
      });
      await page.locator('[data-mention-id="uploads/sample.txt"]').waitFor();
      await page.locator('[contenteditable="true"]').fill('Test task');
      await send.click();
      expect(await page.locator('body').getAttribute('data-sent')).toBe('true');
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
      ).toBeLessThanOrEqual(1);
    } finally {
      await page.close();
    }
  }
});

it('HTML 固定宽页面适应侧栏宽度，并能切回原始尺寸', async () => {
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  page.setDefaultTimeout(5000);
  try {
    await page.goto(`${baseUrl}test/rich-content.html?surface=library`, { timeout: 15000 });
    await page.locator('[data-library-id="1"]').click();
    const frame = page.locator('iframe[title="HTML 预览"]');
    await frame.waitFor();
    await expectPreviewFillsContainer(
      page,
      '[data-html-preview]',
      '[data-preview-mode="html"] > :last-child',
    );
    await expect.poll(() => htmlPreviewFits(page)).toBe(true);
    await expectHtmlPreviewToolbarCentered(page);
    await page
      .frameLocator('iframe[title="HTML 预览"]')
      .locator('[data-script-state="executed"]')
      .waitFor();
    await page
      .frameLocator('iframe[title="HTML 预览"]')
      .locator('body')
      .evaluate(() => {
        parent.postMessage({ type: 'topos.html-preview.layout.v1', width: 1440 }, '*');
        parent.postMessage({ type: 'topos.html-preview.layout.v1', width: 900 }, '*');
      });
    await expect.poll(() => frame.evaluate((element) => element.style.width)).toBe('1440px');
    await resizeHtmlPreviewHeight(page);
    expect(await htmlPreviewFits(page)).toBe(true);
    await page.getByText('原始尺寸', { exact: true }).click();
    expect(await frame.evaluate((e) => e.getBoundingClientRect().width)).toBeGreaterThanOrEqual(
      1280,
    );
    expect(await page.locator('body').getAttribute('data-escaped')).toBeNull();
  } finally {
    await page.close();
  }
});

it('宿主短期地址中的HTML脚本可执行但不能访问父页面', async () => {
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  page.setDefaultTimeout(5000);
  try {
    await page.goto(`${baseUrl}test/rich-content.html?surface=library-hosted`, { timeout: 15000 });
    await page.locator('[data-library-id="1"]').click();
    const frame = page.locator('iframe[title="HTML 预览"]');
    await page
      .frameLocator('iframe[title="HTML 预览"]')
      .locator('[data-hosted-script="executed"]')
      .waitFor();
    expect([
      await frame.getAttribute('src'),
      await frame.getAttribute('srcdoc'),
      await page.locator('body').getAttribute('data-escaped'),
    ]).toEqual([`${baseUrl}html-preview/browser-token`, null, null]);
  } finally {
    await page.close();
  }
});

it('对话信息流里的 HTML 展开后有可见视口，不会只剩预览控制条', async () => {
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  page.setDefaultTimeout(5000);
  try {
    await page.goto(`${baseUrl}test/rich-content.html?surface=inline-html`, { timeout: 15000 });
    await page.locator('[data-inline-file="inline-html"]').evaluate((element) => {
      const frameHeights: number[] = [];
      const root = globalThis as typeof globalThis & {
        previewHeightSamples?: Promise<number[]>;
      };
      root.previewHeightSamples = new Promise((resolve) => {
        const sample = (): void => {
          frameHeights.push(element.getBoundingClientRect().height);
          if (frameHeights.length === 30) {
            resolve(frameHeights);
          } else {
            requestAnimationFrame(sample);
          }
        };
        sample();
      });
    });
    await page.locator('[data-artifact-card="inline-html"]').click();
    const expansionHeights = await page.evaluate(() => {
      const root = globalThis as typeof globalThis & {
        previewHeightSamples?: Promise<number[]>;
      };
      return root.previewHeightSamples;
    });
    expect(expansionHeights).toBeDefined();
    expect(
      new Set(expansionHeights!.map((height) => Math.round(height * 2) / 2)).size,
    ).toBeLessThanOrEqual(2);
    const frame = page.locator('iframe[title="HTML 预览"]');
    await frame.waitFor();
    expect(
      await page
        .frameLocator('iframe[title="HTML 预览"]')
        .locator('html')
        .evaluate(() => document.fullscreenEnabled),
    ).toBe(true);
    await expectPreviewFillsContainer(
      page,
      '[data-html-preview]',
      '[data-inline-file-body="true"]',
    );
    const heights = await verticalSizesAcrossFrames(page, '[data-inline-file="inline-html"]');
    expect(Math.max(...heights) - Math.min(...heights)).toBeLessThanOrEqual(0.5);
    expect((await frame.boundingBox())?.height).toBeGreaterThanOrEqual(280);
    const fixedCanvas = page
      .frameLocator('iframe[title="HTML 预览"]')
      .locator('[data-fixed-canvas]');
    await fixedCanvas.waitFor();
    await expect.poll(() => htmlPreviewFits(page)).toBe(true);
    await resizeHtmlPreviewHeight(page);
    expect(await htmlPreviewFits(page)).toBe(true);
  } finally {
    await page.close();
  }
});

it('图片入场结束后有真实显示尺寸，窄窗口工具栏仍在视口内', async () => {
  const page = await browser.newPage({ viewport: { width: 360, height: 740 } });
  page.setDefaultTimeout(5000);
  try {
    await page.goto(`${baseUrl}test/rich-content.html?surface=library`, { timeout: 15000 });
    await page.locator('[data-library-id="0"]').click();
    await page.locator('[data-preview-overlay] img').click();
    await page.waitForFunction(
      () =>
        (document.querySelector('[data-image-lightbox-source]')?.getBoundingClientRect().width ??
          0) >= 300,
    );
    const image = await page.locator('[data-image-lightbox-source]').boundingBox();
    const actions = await page.locator('[data-image-lightbox-toolbar]').boundingBox();
    expect(image!.height).toBeGreaterThan(50);
    expect(image!.x).toBeGreaterThanOrEqual(0);
    expect(image!.x + image!.width).toBeLessThanOrEqual(361);
    expect(actions!.x).toBeGreaterThanOrEqual(0);
    expect(actions!.x + actions!.width).toBeLessThanOrEqual(361);
    await page.locator('[data-image-lightbox-close]').click();
    await page.locator('[data-image-lightbox]').waitFor({ state: 'detached' });
  } finally {
    await page.close();
  }
});

it('横图与竖图在 100% 时完整落在标题栏和工具栏之间', async () => {
  for (const viewport of [
    { width: 1200, height: 760 },
    { width: 480, height: 760 },
  ]) {
    for (const shape of ['wide', 'tall']) {
      const page = await browser.newPage({ viewport });
      page.setDefaultTimeout(5000);
      try {
        await page.goto(`${baseUrl}test/rich-content.html?surface=image-fit&shape=${shape}`, {
          timeout: 15000,
        });
        const image = page.locator('[data-image-lightbox-source]');
        await image.waitFor();
        await page.waitForFunction(() => {
          const node = document.querySelector<HTMLImageElement>('[data-image-lightbox-source]');
          return node?.complete === true && node.naturalWidth > 0;
        });
        const [imageBox, factsBox, toolbarBox] = await Promise.all([
          image.boundingBox(),
          page.locator('[data-image-lightbox-facts]').boundingBox(),
          page.locator('[data-image-lightbox-toolbar]').boundingBox(),
        ]);
        expect(imageBox).not.toBeNull();
        expect(factsBox).not.toBeNull();
        expect(toolbarBox).not.toBeNull();
        expect(imageBox!.x).toBeGreaterThanOrEqual(0);
        expect(imageBox!.x + imageBox!.width).toBeLessThanOrEqual(viewport.width);
        expect(imageBox!.y).toBeGreaterThanOrEqual(factsBox!.y + factsBox!.height);
        expect(imageBox!.y + imageBox!.height).toBeLessThanOrEqual(toolbarBox!.y);
      } finally {
        await page.close();
      }
    }
  }
});

it('审批长内容独立滚动，展开详情后确认与拒绝仍可操作', async () => {
  for (const width of [1200, 400]) {
    const page = await browser.newPage({ viewport: { width, height: 700 } });
    page.setDefaultTimeout(5000);
    try {
      await page.goto(`${baseUrl}test/rich-content.html?surface=approval`, { timeout: 15000 });
      await page.locator('[data-approval-details] summary').click();
      const command = page.locator('[data-approval-command]');
      await command.evaluate((e) => {
        e.scrollLeft = 1000;
      });
      expect(await command.evaluate((e) => e.scrollLeft)).toBeGreaterThan(0);
      const confirm = await page.locator('[data-answer-confirm]').boundingBox();
      expect(confirm!.y).toBeGreaterThanOrEqual(0);
      expect(confirm!.y + confirm!.height).toBeLessThan(700);
      await page.locator('[data-answer-reject]').click();
      expect(await page.locator('body').getAttribute('data-approval')).toBe('rejected');
    } finally {
      await page.close();
    }
  }
});

it('模型提问的长内容展开后自己滚动，输入框与提交按钮仍在视口内', async () => {
  /*
   * 两档各守一件事。**700 那档守「封顶的是整块」**——只封顶材料也能让内容滚起来，
   * 却会让整块随材料一起长高，答题控件照旧被往外推；实测只封顶材料时整块 434px，
   * 封顶整块是 350px。**260 那档守矮窗口**：只封顶材料要到这个高度才露馅（提交按钮
   * 底边 282 > 260），400px 时两种写法都还过得去。
   */
  for (const height of [700, 260]) {
    const page = await browser.newPage({ viewport: { width: 1000, height } });
    page.setDefaultTimeout(5000);
    try {
      await page.goto(`${baseUrl}test/rich-content.html?surface=ask`, { timeout: 15000 });
      const scroller = page.locator('[data-prompt-scroll]');
      await scroller.waitFor();
      /*
       * **滚动壳不能把折叠顶掉。** 材料区能滚之后，六行钳制很容易被顺手删掉——那样
       * 用户一眼看到的不再是摘要，而是一个要滚很久的小窗口。这里记下折叠态的内容高度，
       * 展开之后再比一次。
       */
      const folded = await scroller.evaluate((node) => node.scrollHeight);
      await page.getByRole('button', { name: '展开全文' }).click();
      await expect
        .poll(() => scroller.evaluate((node) => node.scrollHeight))
        .toBeGreaterThan(folded * 2);
      await expect
        .poll(() =>
          scroller.evaluate((node) => {
            node.scrollTop = 200;
            return node.scrollTop;
          }),
        )
        .toBeGreaterThan(0);
      const field = await page.locator('[data-answer-text]').boundingBox();
      const submit = await page.locator('[data-answer-submit]').boundingBox();
      expect(field!.y + field!.height).toBeLessThanOrEqual(height);
      expect(submit!.y + submit!.height).toBeLessThanOrEqual(height);
      const block = await page.locator('[data-composer-answer]').boundingBox();
      expect(block!.height).toBeLessThanOrEqual(height / 2 + 1);
      /*
       * **提问区不许盖住下面的工具栏。** 材料有地板、答题那半截不收缩，两者相加可能
       * 超过封顶；封顶的盒子若不自己兜住溢出，超出的部分会照旧画在盒子外面，压在工具栏
       * 上——控件于是从「被顶出视口」变成「点不到」，用户一样答不了题。
       *
       * 判据用命中测试而不是坐标：被裁掉的元素坐标照旧存在，只有命中测试答得出「这个点
       * 上的东西是谁」。
       */
      expect(
        await page.evaluate(() => {
          const tools = document
            .querySelector('[data-composer-tools="left"]')!
            .getBoundingClientRect();
          const hit = document.elementFromPoint(
            tools.x + tools.width / 2,
            tools.y + tools.height / 2,
          );
          return hit?.closest('[data-composer-answer]') === null;
        }),
      ).toBe(true);
    } finally {
      await page.close();
    }
  }
});
