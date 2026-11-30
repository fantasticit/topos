/* eslint-env browser */
export async function invokeFrames(page, method, arg) {
  return Promise.all(
    page.frames().map(async (frame, index) => {
      try {
        if (frame !== page.mainFrame()) {
          const element = await frame.frameElement();
          if (!(await element.isVisible())) {
            return { index, hidden: true };
          }
          const isSurface = await element.getAttribute('data-plugin-surface');
          if (!isSurface && ['about:blank', 'about:srcdoc', ''].includes(frame.url())) {
            return { index, hidden: true, reason: 'auxiliary-frame' };
          }
        }
        return {
          index,
          path: new URL(frame.url() || 'about:blank').pathname,
          trace: await frame.evaluate(({ method, arg }) => window.__r27g?.[method](arg), {
            method,
            arg: method === 'start' && frame !== page.mainFrame() ? {} : arg,
          }),
        };
      } catch (error) {
        return { index, unavailable: error.message };
      }
    }),
  );
}
export async function waitStable(page, timeout) {
  const deadline = Date.now() + timeout;
  let states;
  do {
    await invokeFrames(page, 'ready');
    states = await invokeFrames(page, 'status');
    const relevant = states.filter((row) => !row.hidden);
    if (relevant.length && relevant.every((row) => row.trace?.stable && row.trace?.meaningful)) {
      return states;
    }
    await page.evaluate(() => new Promise(requestAnimationFrame));
  } while (Date.now() < deadline);
  const error = new Error('页面或可见 surface 在期限内没有达到稳定状态');
  error.frameStates = states;
  throw error;
}
// 运行在页面中，只识别既有提示条真实命中；不修改样式或绕过指针检查。
export function blockingRuntimeNotice(node) {
  const box = node.getBoundingClientRect();
  const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
  const notice = hit?.closest('[role="status"][class*="runtimeNotice"]');
  if (!notice || notice.contains(node)) {
    return null;
  }
  const rect = notice.getBoundingClientRect();
  return {
    text: notice.textContent,
    box: [rect.x, rect.y, rect.width, rect.height],
    target: node.getAttribute('aria-label'),
    at: Date.now(),
  };
}
export function createDriver(page, { timeout, onIntervention }) {
  async function locate(action, inFrames = false) {
    const deadline = Date.now() + timeout;
    do {
      for (const frame of inFrames ? page.frames() : [page.mainFrame()]) {
        try {
          if (frame !== page.mainFrame() && !(await (await frame.frameElement()).isVisible())) {
            continue;
          }
          const scope = action.scope ? frame.locator(action.scope) : frame;
          const locator = action.css
            ? scope.locator(action.css)
            : scope.getByRole(action.role ?? 'button', {
                name: action.regex ? new RegExp(action.name) : action.name,
                exact: !action.regex,
              });
          for (const candidate of await locator.all()) {
            if (await candidate.isVisible()) {
              return candidate;
            }
          }
        } catch {
          /* frame 导航中下一 tick 重试；最终错误由现场快照补足。 */
        }
      }
      await page.evaluate(() => new Promise(requestAnimationFrame));
    } while (Date.now() < deadline);
    throw new Error(`入口未找到：${JSON.stringify(action)}`);
  }
  async function click(node) {
    const blocker = await node.evaluate(blockingRuntimeNotice);
    if (blocker) {
      onIntervention({
        kind: 'runtime-notice-blocked-pointer',
        ...blocker,
        action: 'close-existing-button',
      });
      const notice = page.locator('[role="status"][class*="runtimeNotice"]');
      await notice.getByRole('button', { name: '关闭', exact: true }).click({ timeout });
    }
    return node.click({ timeout });
  }
  async function act(action, inFrames = false) {
    if (action.kind === 'press') {
      return page.keyboard.press(action.key);
    }
    if (action.kind === 'observe') {
      return page.waitForFunction(
        (until) => performance.timeOrigin + performance.now() >= until,
        Date.now() + action.durationMs,
        { polling: 'raf', timeout: action.durationMs + timeout },
      );
    }
    if (action.kind === 'clear') {
      if (page.__r27gDraft) {
        await page.__r27gDraft.node.fill(page.__r27gDraft.original ?? '');
      }
      return;
    }
    const node = await locate(action, inFrames);
    if (action.kind === 'hover') {
      return node.hover({ timeout });
    }
    if (action.kind === 'type') {
      const original = await node.evaluate((el) => ('value' in el ? el.value : el.textContent));
      page.__r27gDraft = { node, original };
      return node.pressSequentially(action.text, { timeout });
    }
    if (action.kind === 'drag') {
      const box = await node.boundingBox();
      if (!box) {
        throw new Error('滑块没有可见几何');
      }
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      try {
        await page.mouse.move(box.x + box.width / 2 + 30, box.y + box.height / 2, { steps: 12 });
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 12 });
      } finally {
        await page.mouse.up();
      }
      return;
    }
    return click(node);
  }
  return { locate, act };
}
