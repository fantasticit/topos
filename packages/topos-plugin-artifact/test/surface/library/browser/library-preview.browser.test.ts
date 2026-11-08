/**
 * 「我的文件」页里的文件预览在真浏览器里的版面与 HTML 隔离（自 App 的 rich-content / pptx
 * 浏览器用例迁入，硬切 C3c）。
 */
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, expect, it } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
let server: ViteDevServer;
let browser: Browser;
let baseUrl: string;

beforeAll(async () => {
  server = await createServer({
    root,
    configFile: false,
    resolve: {
      alias: {
        '@topos/ui': path.resolve(root, '../topos-ui/src'),
        '@topos/plugin-ui-api': path.resolve(root, '../topos-plugin-ui-api/src/index.ts'),
        '@topos/core/protocol': path.resolve(root, '../topos-core/src/protocol/index.ts'),
      },
    },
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

it('资料库操作垂直居中，点击图片打开预览，HTML 在 iframe 渲染', async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
  page.setDefaultTimeout(5000);
  try {
    await page.goto(`${baseUrl}test/surface/library/browser/library-preview.html?surface=library`, {
      timeout: 15000,
    });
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
    await page.goto(`${baseUrl}test/surface/library/browser/library-preview.html?surface=library`, {
      timeout: 15000,
    });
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

it('HTML 固定宽页面适应侧栏宽度，并能切回原始尺寸', async () => {
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  page.setDefaultTimeout(5000);
  try {
    await page.goto(`${baseUrl}test/surface/library/browser/library-preview.html?surface=library`, {
      timeout: 15000,
    });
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
    await page.goto(
      `${baseUrl}test/surface/library/browser/library-preview.html?surface=library-hosted`,
      { timeout: 15000 },
    );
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

it('图片入场结束后有真实显示尺寸，窄窗口工具栏仍在视口内', async () => {
  const page = await browser.newPage({ viewport: { width: 360, height: 740 } });
  page.setDefaultTimeout(5000);
  try {
    await page.goto(`${baseUrl}test/surface/library/browser/library-preview.html?surface=library`, {
      timeout: 15000,
    });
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

it('PPTX 在「我的文件」预览栏占满正文边界', async () => {
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  try {
    await page.goto(`${baseUrl}test/surface/library/browser/library-preview.html?surface=pptx`);
    await page.locator('[data-library-id="pptx"]').click();
    const libraryPreview = page.locator('[data-preview-pptx-state="ready"]');
    await libraryPreview.waitFor({ timeout: 60_000 });
    const [libraryRect, libraryBodyRect] = await Promise.all([
      libraryPreview.boundingBox(),
      page.locator('[data-preview-mode="pptx"] > :last-child').boundingBox(),
    ]);
    expect(libraryRect).toEqual(libraryBodyRect);
  } finally {
    await page.close();
  }
}, 90_000);

it('窄窗口打开慢速 DOCX 时预览占位独占正文而不挤压文件表', async () => {
  const page = await browser.newPage({ viewport: { width: 360, height: 740 } });
  try {
    await page.goto(
      `${baseUrl}test/surface/library/browser/library-preview.html?surface=slow-preview`,
    );
    await page.locator('[data-library-id="slow"]').click();
    await page.locator('[data-preview-loading]').waitFor();
    const state = await page.locator('[data-library-content]').evaluate((element) => {
      const table = element.querySelector('[data-library-name]');
      const preview = element.querySelector('[data-preview-loading]');
      return {
        open: element.getAttribute('data-preview-open'),
        tableDisplay: table === null ? null : getComputedStyle(table).display,
        previewWidth: preview?.getBoundingClientRect().width,
        contentWidth: element.getBoundingClientRect().width,
      };
    });
    expect(state.open).toBe('true');
    expect(state.tableDisplay).toBe('none');
    expect(state.previewWidth).toBe(state.contentWidth);
  } finally {
    await page.close();
  }
});
