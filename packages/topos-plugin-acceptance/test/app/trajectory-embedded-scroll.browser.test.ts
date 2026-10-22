// @vitest-environment node
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import react from '@vitejs/plugin-react';
import { chromium, type Browser } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, expect, it } from 'vitest';

const packages = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..', '..');
const appRoot = path.join(packages, 'topos-app');
const surfaceRoot = path.join(packages, 'topos-plugin-trajectory');
let server: ViteDevServer;
let browser: Browser;
let baseUrl: string;
let bundleDirectory: string;
const run = promisify(execFile);

beforeAll(async () => {
  bundleDirectory = mkdtempSync(path.join(os.tmpdir(), 'trajectory-embedded-'));
  await run(
    process.execPath,
    [
      path.join(packages, 'topos-plugin-acceptance/node_modules/vite/bin/vite.js'),
      'build',
      '--config',
      path.join(surfaceRoot, 'vite.surface.config.ts'),
      '--mode',
      'embedded',
      '--outDir',
      bundleDirectory,
      '--logLevel',
      'silent',
    ],
    { cwd: surfaceRoot, env: { ...process.env, NODE_ENV: 'production' }, maxBuffer: 10_000_000 },
  );
  const bundle = readFileSync(path.join(bundleDirectory, 'embedded.js'));
  if (!bundle.includes('mountPluginSurface')) {
    throw new Error('嵌入构建产物缺少界面挂载入口');
  }
  server = await createServer({
    root: appRoot,
    configFile: false,
    plugins: [
      {
        name: 'trajectory-bundle-fixture',
        configureServer(vite) {
          vite.middlewares.use('/real-surface.js', (_request, response) => {
            response.setHeader('Content-Type', 'text/javascript; charset=utf-8');
            response.end(bundle);
          });
        },
      },
      react(),
    ],
    resolve: { alias: { '@': path.join(appRoot, 'src') } },
    server: { host: '127.0.0.1', port: 0 },
  });
  await server.listen();
  baseUrl = server.resolvedUrls?.local[0] ?? '';
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser?.close();
  await server?.close();
  if (bundleDirectory !== undefined) {
    rmSync(bundleDirectory, { recursive: true, force: true });
  }
});

it('真实轨迹构建产物嵌入弹窗后，账本与详情独立滚动', async () => {
  const page = await browser.newPage({ viewport: { width: 1180, height: 760 } });
  try {
    await page.goto(
      `${baseUrl}test/trajectory-modal-preview.html?embedded&surfacePath=/real-surface.js`,
    );
    await page.locator('[data-trajectory-ledger] button').first().waitFor({ timeout: 10_000 });
    await page.locator('[data-trajectory-ledger] button').first().click();
    await page.getByRole('tab', { name: '内容' }).click();
    await page.waitForFunction(() =>
      document.querySelector('.ant-modal')?.getAttribute('style')?.includes('820px'),
    );
    const shot = process.env['TOPOS_TRAJECTORY_EMBEDDED_SHOT'];
    if (shot !== undefined) {
      await page.screenshot({ path: shot });
    }
    const measurements = await page.evaluate(() => {
      const modal = document.querySelector<HTMLElement>('.ant-modal');
      const body = document.querySelector<HTMLElement>('.ant-modal-body');
      const root = document.querySelector<HTMLElement>('[data-plugin-surface-root]');
      const ledger = document.querySelector<HTMLElement>('[data-trajectory-ledger]');
      const detail = document.querySelector<HTMLElement>(
        '[data-trajectory-detail] [role="tabpanel"]',
      );
      if (!modal || !body || !root || !ledger || !detail) {
        throw new Error('真实轨迹弹窗未完整挂载');
      }
      const rightBefore = detail.scrollTop;
      ledger.scrollTop = 500;
      const rightStayed = detail.scrollTop === rightBefore;
      const leftPosition = ledger.scrollTop;
      detail.scrollTop = 500;
      return {
        modalHeight: modal.getBoundingClientRect().height,
        bodyOverflow: body.scrollHeight - body.clientHeight,
        rootHeight: root.getBoundingClientRect().height,
        bodyHeight: body.getBoundingClientRect().height,
        ledgerOverflow: ledger.scrollHeight - ledger.clientHeight,
        detailOverflow: detail.scrollHeight - detail.clientHeight,
        ledgerScrolled: ledger.scrollTop,
        detailScrolled: detail.scrollTop,
        rightStayed,
        leftStayed: ledger.scrollTop === leftPosition,
      };
    });
    expect(measurements.modalHeight).toBeGreaterThan(600);
    expect(measurements.bodyOverflow).toBe(0);
    expect(Math.abs(measurements.rootHeight - measurements.bodyHeight)).toBeLessThan(1);
    expect(measurements.ledgerOverflow).toBeGreaterThan(0);
    expect(measurements.detailOverflow).toBeGreaterThan(0);
    expect(measurements.ledgerScrolled).toBeGreaterThan(0);
    expect(measurements.detailScrolled).toBeGreaterThan(0);
    expect(measurements.rightStayed).toBe(true);
    expect(measurements.leftStayed).toBe(true);
  } finally {
    await page.close();
  }
}, 60_000);
