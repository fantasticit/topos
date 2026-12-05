/* eslint-env browser */
/* global taskSpace */
// 手工状态采样，无新增样式断言测试。先在 5192 开发服打开本目录 acceptance.html。
const task = await taskSpace('消息操作按钮一致性');
const page = task.page('p1');
const root = '[data-row-actions]';
const copy = `${root} button[aria-label="复制这条回复"]`;
const comment = `${root} button[aria-label="评论"]`;
const more = `${root} button[aria-label="消息操作"]`;
async function state(selector) {
  return page.evaluate(async (target) => {
    const node = document.querySelector(target);
    await Promise.all(node.getAnimations().map((animation) => animation.finished.catch(() => {})));
    const css = getComputedStyle(node);
    return {
      color: css.color,
      background: css.backgroundColor,
      width: css.width,
      height: css.height,
      transition: css.transition,
      outline: css.outline,
      focused: document.activeElement === node,
      focusVisible: node.matches(':focus-visible'),
    };
  }, selector);
}
const results = [];
for (const scenario of [
  { scheme: 'light', width: 1260, height: 800 },
  { scheme: 'dark', width: 1260, height: 800 },
  { scheme: 'dark', width: 480, height: 740 },
]) {
  await page.cdp('Emulation.setDeviceMetricsOverride', {
    width: scenario.width,
    height: scenario.height,
    deviceScaleFactor: 1,
    mobile: false,
  });
  const url = new URL(await page.url());
  url.searchParams.set('scheme', scenario.scheme);
  url.searchParams.set('wallpaper', 'on');
  await page.goto(url.href);
  await page.waitForSelector(more, { state: 'attached' });
  await page.hover('article[data-role="assistant"]');
  await page.hover('article[data-role="assistant"]');
  const defaults = await page.evaluate(() =>
    [...document.querySelectorAll('button[aria-label]')].map((node) => ({
      label: node.getAttribute('aria-label'),
      color: getComputedStyle(node).color,
    })),
  );
  await page.hover(copy);
  const copyHover = await state(copy);
  await page.mouse.down();
  const copyActive = await state(copy);
  await page.mouse.up();
  await page.hover(more);
  const moreHover = await state(more);
  await page.mouse.down();
  const moreActive = await state(more);
  await page.mouse.up();
  // 鼠标抬起已打开菜单，Esc 返回，再用 Tab 到达按钮。
  await page.keyboard.press('Escape');
  await page.hover('article[data-role="assistant"]');
  await page.focus(copy);
  await page.keyboard.press('Tab');
  const commentFocus = await state(comment);
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  const moreFocus = await state(more);
  await page.keyboard.press('Enter');
  await page.waitForSelector('[role=menu]');
  const menu = await page.evaluate(() =>
    [...document.querySelectorAll('[role=menuitem]')].map((node) => node.textContent),
  );
  await page.keyboard.press('Escape');
  const returnedFocus = await page.evaluate(() =>
    document.activeElement?.getAttribute('aria-label'),
  );
  results.push({
    ...scenario,
    defaults,
    copyHover,
    moreHover,
    copyActive,
    moreActive,
    commentFocus,
    moreFocus,
    menu,
    returnedFocus,
  });
}
const fs = await import('node:fs/promises');
await fs.writeFile('/tmp/topos-message-action-results.json', JSON.stringify(results, null, 2));
process.stdout.write(`${JSON.stringify(results)}\n`);
