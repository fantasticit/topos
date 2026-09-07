/** 实现验收：只访问无宿主连接的画廊夹具，不能代替真实授权链验收。 */
/* global document: readonly, innerHeight: readonly, innerWidth: readonly */
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const { chromium } = require(process.argv[2]);
const browser = await chromium.launch({ headless: true, executablePath: process.argv[3] });
const patternView = process.argv[4] === 'patterns';
try {
  const page = await browser.newPage();
  await page.route('**/__topos-*', (route) => route.fulfill({ status: 404, body: '' }));
  const errors = [];
  page.on('pageerror', (error) => {
    errors.push(String(error));
    process.stdout.write(`pageerror: ${String(error)}\n`);
  });
  for (const [width, height, scheme] of [
    [1360, 900, 'light'],
    [1360, 900, 'dark'],
    [390, 600, 'light'],
    [390, 600, 'dark'],
  ]) {
    await page.setViewportSize({ width, height });
    await page.goto(`http://127.0.0.1:5173/gallery/approval-preview.html?long&scheme=${scheme}`);
    await page.locator('[data-answer-confirm]').waitFor();
    await page.evaluate(() => document.fonts.ready);
    const dimensions = await page.evaluate(() => {
      const panel = document.querySelector('[data-permission-panel]').getBoundingClientRect();
      const confirm = document.querySelector('[data-answer-confirm]').getBoundingClientRect();
      const command = document.querySelector('[data-approval-command]');
      return {
        panelHeight: panel.height,
        limit: Math.min(420, innerHeight / 2),
        confirmTop: confirm.top,
        confirmBottom: confirm.bottom,
        confirmRight: confirm.right,
        width: innerWidth,
        height: innerHeight,
        commandScrollable: command.scrollHeight > command.clientHeight,
      };
    });
    if (
      dimensions.panelHeight > dimensions.limit + 1 ||
      dimensions.confirmTop < 0 ||
      dimensions.confirmBottom > height ||
      dimensions.confirmRight > width ||
      !dimensions.commandScrollable
    ) {
      throw new Error(`布局验收失败：${JSON.stringify(dimensions)}`);
    }
    await page
      .getByRole('combobox')
      .selectOption(patternView ? 'pattern' : 'never', { timeout: 5000 })
      .catch(async (error) => {
        process.stdout.write(`选择失败现场：${await page.locator('body').innerText()}\n`);
        throw error;
      });
    if (patternView) {
      await page.locator('[data-command-patterns]').waitFor();
      const range = await page.evaluate(() => {
        const body = document.querySelector('[data-permission-scroll]');
        body.scrollTop = 0;
        const bottom = body.getBoundingClientRect().bottom;
        const candidate = document.querySelector('[data-candidate-range]').getBoundingClientRect();
        return { bottom, rangeBottom: candidate.bottom };
      });
      process.stdout.write(`模式范围：${JSON.stringify(range)}\n`);
      if (range.rangeBottom > range.bottom + 1) {
        throw new Error('通配范围被裁剪，需优化窄窗口信息层级。');
      }
    } else {
      await page.locator('[data-denial-behavior="rule"]').waitFor();
    }
    await page.screenshot({
      path: fileURLToPath(
        new URL(
          `verification-ux-${patternView ? '09' : '08'}-${width}-${scheme}.png`,
          import.meta.url,
        ),
      ),
    });
    process.stdout.write(`${width}x${height} ${scheme}: ${JSON.stringify(dimensions)}\n`);
  }
  if (errors.length) {
    throw new Error(errors.join('\n'));
  }
} finally {
  await browser.close();
}
