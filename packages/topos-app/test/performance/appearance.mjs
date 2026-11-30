// 通过真实界面切换测试条件；测量结束后恢复原选择，不直接写宿主配置。
export async function prepareAppearance(page, scheme, wallpaper, act, locate) {
  const open = async () => {
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await act({ role: 'button', name: '设置' });
    await act({ role: 'button', name: '外观', scope: '[aria-label="设置栏目"]' }, true);
  };
  await open();
  const active = await locate(
    { css: '[role="group"][aria-label="显示模式"] button[aria-pressed="true"]' },
    true,
  );
  const originalScheme = await active.getAttribute('data-scheme-option');
  if (!['light', 'dark', 'system'].includes(originalScheme)) {
    throw new Error('外观显示模式未提供可恢复的选中值');
  }
  const firstMedia = await locate({ css: '[data-media-choice][aria-pressed="true"]' }, true);
  const group = firstMedia.locator('..');
  const choices = group.locator('[data-media-choice]');
  const count = await choices.count();
  const originalIndex = await firstMedia.evaluate((node) =>
    [...node.parentElement.querySelectorAll('[data-media-choice]')].indexOf(node),
  );
  const applyMedia = async (index) => {
    const selected = await locate({ css: '[data-media-choice][aria-pressed="true"]' }, true);
    const currentChoices = selected.locator('..').locator('[data-media-choice]');
    await currentChoices.nth(index).click();
    await currentChoices.nth(index).evaluate(async (node) => {
      const deadline = performance.now() + 10000;
      while (node.getAttribute('aria-pressed') !== 'true' || node.disabled) {
        if (performance.now() > deadline) {
          throw new Error('壁纸选择未能保存');
        }
        await new Promise(requestAnimationFrame);
      }
    });
  };
  const restore = async () => {
    await open();
    await act({ css: `[data-scheme-option="${originalScheme}"]` }, true);
    await applyMedia(originalIndex);
    await page.keyboard.press('Escape');
  };
  try {
    await act({ css: `[data-scheme-option="${scheme}"]` }, true);
    if (wallpaper === 'on' && count < 2) {
      throw new Error('没有可测壁纸；请先通过外观界面添加真实壁纸');
    }
    await applyMedia(wallpaper === 'off' ? 0 : Math.max(1, originalIndex));
    await page.keyboard.press('Escape');
    await page.waitForFunction(
      ({ scheme, wallpaper }) =>
        document.documentElement.dataset.scheme === scheme &&
        Boolean(document.querySelector('[data-background-preview-layer]')) === (wallpaper === 'on'),
      { scheme, wallpaper },
    );
    return restore;
  } catch (error) {
    try {
      await restore();
    } catch (cleanupError) {
      error.cleanupError = cleanupError.message;
    }
    throw error;
  }
}
