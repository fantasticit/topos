// 等真实动画结束，不禁用动效，不用固定墙钟等待冒充稳定。
export async function settleCapture(page) {
  await page.evaluate(async () => {
    const frame = () => new Promise((resolve) => globalThis.requestAnimationFrame(resolve));
    await globalThis.document.fonts.ready;
    await Promise.all(
      [...globalThis.document.images].map((image) => image.decode().catch(() => undefined)),
    );
    let previous = '';
    let stable = 0;
    const deadline = globalThis.performance.now() + 15000;
    while (stable < 3) {
      if (globalThis.performance.now() > deadline) {
        throw new Error('设计截图未达到动画和布局稳定终态');
      }
      await frame();
      globalThis.settleDraftLayout?.();
      const active = globalThis.document.getAnimations().filter((animation) => {
        const timing = animation.effect?.getComputedTiming();
        return (
          timing &&
          Number.isFinite(timing.endTime) &&
          !['finished', 'idle'].includes(animation.playState)
        );
      });
      const overlays = [
        ...globalThis.document.querySelectorAll(
          '[data-model-menu], [data-permission-menu], [data-permission-panel], .draft-quota-detail',
        ),
      ].filter((node) => node.getClientRects().length);
      const signature = overlays.map((node) => {
        const box = node.getBoundingClientRect();
        let opacity = 1;
        for (let parent = node; parent; parent = parent.parentElement) {
          opacity *= Number(globalThis.getComputedStyle(parent).opacity);
        }
        return [box.x, box.y, box.width, box.height, opacity].map((value) => value.toFixed(2));
      });
      const current = JSON.stringify(signature);
      const opaque = signature.every((values) => Number(values[4]) >= 0.99);
      stable = !active.length && opaque && current === previous ? stable + 1 : 0;
      previous = current;
    }
  });
}
export async function readCapture(page) {
  return page.evaluate(() => {
    const boxOf = (node) => {
      const box = node.getBoundingClientRect();
      return {
        left: box.left,
        right: box.right,
        top: box.top,
        bottom: box.bottom,
        width: box.width,
        height: box.height,
      };
    };
    const visible = (selector) =>
      [...globalThis.document.querySelectorAll(selector)].filter(
        (node) => node.getClientRects().length,
      );
    const overlays = visible(
      '[data-model-menu], [data-permission-menu], [data-permission-panel], .draft-quota-detail',
    ).map((node) => {
      let opacity = 1;
      for (let parent = node; parent; parent = parent.parentElement) {
        opacity *= Number(globalThis.getComputedStyle(parent).opacity);
      }
      return {
        ...boxOf(node),
        opacity,
        scrollWidth: node.scrollWidth,
        clientWidth: node.clientWidth,
      };
    });
    const rows = visible('[data-draft-permission-row]').map(boxOf);
    return {
      copy: [...new Set(visible('[data-copy]').map((node) => node.dataset.copy))],
      changes: [...new Set(visible('[data-draft-change]').map((node) => node.dataset.draftChange))],
      overflow: globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
      actualShell: Boolean(globalThis.document.querySelector('[data-shell]')),
      actualTranscript: Boolean(globalThis.document.querySelector('[data-role="assistant"]')),
      actualComposer: Boolean(
        globalThis.document.querySelector('[data-composer-model], [data-composer-answer]'),
      ),
      overlays,
      clipped: overlays.some(
        (box) =>
          box.left < -1 ||
          box.right > globalThis.innerWidth + 1 ||
          box.top < 0 ||
          box.bottom > globalThis.innerHeight + 1 ||
          box.scrollWidth > box.clientWidth + 1,
      ),
      translucent: overlays.some((box) => box.opacity < 0.99),
      permissionRows: rows,
      permissionOverlap: rows.some(
        (row, index) => index > 0 && row.top < rows[index - 1].bottom - 1,
      ),
      permissionMisaligned: rows.some(
        (row) => Math.abs(row.left - rows[0].left) > 1 || Math.abs(row.right - rows[0].right) > 1,
      ),
      quotaDetail:
        visible('.draft-quota-detail [data-copy="N07"]').length > 0 &&
        visible('.draft-quota-detail [role="progressbar"]').length > 0,
      quotaSummary: visible('[data-quota-trigger] [data-copy="N07"]').length > 0,
    };
  });
}
