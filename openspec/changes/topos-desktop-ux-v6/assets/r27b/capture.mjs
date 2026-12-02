/* global document */
/** 交给已有流程截图脚本调用；移开鼠标，按字体与动画完成信号取证，不使用固定等待。 */
export async function captureSettled(page, path) {
  await page.mouse.move(0, 0);
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await page.waitForFunction(() =>
    document.getAnimations().every((animation) => {
      const iterations = animation.effect?.getTiming().iterations;
      return iterations === Infinity || ['finished', 'idle'].includes(animation.playState);
    }),
  );
  await page.screenshot({ path });
}
