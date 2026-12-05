/* eslint-env browser */
/* global taskSpace */
// 使用 ego-browser nodejs -e "$(cat 此文件)"，开发服务器需在 5191 端口。
const task = await taskSpace('流式卡片抖动诊断');
const page = task.page('p1');
const results = [];
for (const scenario of [
  { scheme: 'light', width: 1260, height: 900 },
  { scheme: 'dark', width: 1260, height: 900 },
  { scheme: 'dark', width: 480, height: 740 },
]) {
  await page.cdp('Emulation.setDeviceMetricsOverride', {
    width: scenario.width,
    height: scenario.height,
    deviceScaleFactor: 1,
    mobile: false,
  });
  const base = await page.url();
  const url = new URL(base);
  url.searchParams.set('scheme', scenario.scheme);
  await page.goto(url.href);
  await page.waitForSelector('[data-image-tile-state=ready]');
  const result = await page.evaluate(async () => {
    const pane = document.querySelector('[data-scroll-pane]');
    const file = document.querySelector('[data-turn-session-files]');
    const card = document.querySelector('[data-request]');
    const tile = document.querySelector('[data-image-tile]');
    const afterPaint = () =>
      new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
    const shifts = [];
    const paint = new PerformanceObserver((list) =>
      shifts.push(...list.getEntries().map((entry) => entry.value)),
    );
    paint.observe({ type: 'layout-shift' });
    let removed = 0;
    const observer = new MutationObserver((entries) => {
      for (const entry of entries) {
        for (const node of entry.removedNodes) {
          if (
            node.nodeType === 1 &&
            (node === file || node.contains(file) || node === card || node.contains(card))
          ) {
            removed += 1;
          }
        }
      }
    });
    observer.observe(pane, { childList: true, subtree: true });
    const trace = [];
    for (let i = 0; i < 60; i += 1) {
      if (i % 3 === 0) {
        window.dispatchEvent(new Event('fixture-delta'));
      }
      await afterPaint();
      trace.push(file.getBoundingClientRect().top);
    }
    observer.disconnect();
    paint.disconnect();
    pane.scrollTop -= 250;
    await afterPaint();
    await afterPaint();
    const readingBefore = pane.scrollTop;
    window.dispatchEvent(new Event('fixture-delta'));
    await afterPaint();
    await afterPaint();
    const readingAfter = pane.scrollTop;
    pane.scrollTop = pane.scrollHeight;
    await afterPaint();
    const beforeResize = file.getBoundingClientRect().top;
    tile.style.minHeight = `${tile.getBoundingClientRect().height + 80}px`;
    for (let i = 0; i < 4; i += 1) {
      await afterPaint();
    }
    const asyncBottomGap = pane.scrollHeight - pane.clientHeight - pane.scrollTop;
    return {
      trace,
      maxTravel: Math.max(...trace) - Math.min(...trace),
      removed,
      readingBefore,
      readingAfter,
      asyncBottomGap,
      beforeResize,
      layoutShifts: shifts,
    };
  });
  results.push({ ...scenario, ...result });
}
process.stdout.write(`${JSON.stringify(results)}\n`);
const fs = await import('node:fs/promises');
await fs.writeFile('/tmp/topos-streaming-measure.json', JSON.stringify(results, null, 2));
