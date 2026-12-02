/* global ClipboardEvent, DataTransfer, document, navigator, window -- 以下代码经 Playwright 在页面内执行 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({
  viewport: { width: 1100, height: 760 },
  permissions: ['clipboard-read', 'clipboard-write'],
});
const page = await context.newPage();
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
const runId = randomUUID();
const base = `http://127.0.0.1:4271/test/browser/r27a.html?runId=${runId}`;
const input = page.locator('.xterm-helper-textarea').filter({ visible: true });
const terminalScreen = page.locator('.xterm-screen').filter({ visible: true });
const output = (marker) =>
  page.waitForFunction((value) => window.r27a.output.split(/\r?\n/u).includes(value), marker);
const command = async (text) => {
  await input.focus();
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
};
try {
  if (process.env.R27A_FOCUS_LOG) {
    await page.addInitScript(() => {
      window.r27aFocusEvents = [];
      const record = (type, detail) =>
        window.r27aFocusEvents.push({
          type,
          time: performance.now(),
          active: document.activeElement?.getAttribute('class'),
          ...detail,
        });
      for (const type of ['focusin', 'focusout', 'keydown']) {
        document.addEventListener(
          type,
          (event) =>
            record(type, {
              target: event.target?.getAttribute?.('class'),
              key: event.key,
            }),
          true,
        );
      }
      const focus = window.HTMLElement.prototype.focus;
      window.HTMLElement.prototype.focus = function (...args) {
        record('focus-call', { target: this.getAttribute('class'), stack: new Error().stack });
        const result = focus.apply(this, args);
        record('focus-return', { target: this.getAttribute('class') });
        return result;
      };
    });
  }
  await page.goto(base);
  await page.waitForFunction(() => window.r27a?.ready);
  assert.equal(await page.getByRole('tab').count(), 0, '独立运行作用域不能恢复旧标签');
  // 普通 DOM 对照：原生快捷键是否真的产生 copy，独立于产品处理器。
  await page.evaluate(async () => {
    await navigator.clipboard.writeText('');
    const probe = document.createElement('textarea');
    probe.id = 'native-copy-probe';
    probe.value = 'R27A_NATIVE_COPY_PROBE';
    probe.addEventListener('copy', () => {
      window.r27a.nativeCopyEvents = (window.r27a.nativeCopyEvents ?? 0) + 1;
    });
    document.body.append(probe);
    probe.focus();
    probe.select();
  });
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+c' : 'Control+c');
  console.log(
    '原生复制对照',
    await page.evaluate(async () => ({
      platform: navigator.platform,
      events: window.r27a.nativeCopyEvents ?? 0,
      clipboard: await navigator.clipboard.readText(),
    })),
  );
  await page.locator('#native-copy-probe').evaluate((element) => element.remove());
  await page.getByRole('button', { name: '新建终端', exact: true }).first().click();
  await input.waitFor();
  await command("printf '\\nR27A_BROWSER\\n'");
  await output('R27A_BROWSER');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  await page.waitForFunction(
    () => window.r27a.output.split(/\r?\n/u).filter((line) => line === 'R27A_BROWSER').length === 2,
  );
  const originalSize = await page.evaluate(() => window.r27a.sizes.at(-1));
  await page.setViewportSize({ width: 760, height: 550 });
  await page.waitForFunction((before) => {
    const latest = window.r27a.sizes.at(-1);
    return latest && (latest.columns !== before.columns || latest.rows !== before.rows);
  }, originalSize);
  const size = await page.evaluate(() => window.r27a.sizes.at(-1));
  await command('stty size');
  await output(`${size.rows} ${size.columns}`);
  await command(
    `python3 -u -c 'import signal; signal.signal(signal.SIGINT, lambda *_: (print("\\nR27A_SIGINT", flush=True), exit(0))); print("R27A_BUSY", flush=True); signal.pause()'`,
  );
  await output('R27A_BUSY');
  assert.equal(await page.evaluate(() => window.r27a.activeTerminal.getSelection()), '');
  await page.keyboard.press('Control+c');
  await output('R27A_SIGINT');
  await command("printf '\\nR27A_CANCELLED\\n'");
  await output('R27A_CANCELLED');
  await input.evaluate((element) => {
    const data = new DataTransfer();
    data.setData('text/plain', "printf '\\nR27A_PASTE\\n'");
    element.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
    );
  });
  await page.keyboard.press('Enter');
  await output('R27A_PASTE');
  await page.getByRole('button', { name: '新建终端', exact: true }).click();
  await page.getByRole('tab').nth(1).waitFor();
  await page.getByRole('tab').first().click();
  await page.getByRole('button', { name: '关闭终端 2' }).click();
  await page.waitForFunction(() => document.querySelectorAll('[role="tab"]').length === 1);
  await command("printf '\\nR27A_SURVIVOR\\n'");
  await output('R27A_SURVIVOR');
  // 通过真实浏览器选择与复制事件验证系统剪贴板路径。
  const marker = 'R27A_SURVIVOR';
  // 控制层已读到输出不代表 xterm 的异步 write 已解析，等待真实 buffer。
  await page.waitForFunction((text) => {
    const term = window.r27a.activeTerminal;
    if (!term) {
      return false;
    }
    for (let row = term.buffer.active.length - 1; row >= 0; row--) {
      if (term.buffer.active.getLine(row)?.translateToString(true) === text) {
        return true;
      }
    }
    return false;
  }, marker);
  const drag = await page.evaluate((text) => {
    const term = window.r27a.activeTerminal;
    if (!term) {
      throw new Error('当前没有可见终端');
    }
    const buffer = term.buffer.active;
    let row = buffer.length - 1;
    while (row >= 0 && buffer.getLine(row)?.translateToString(true) !== text) {
      row--;
    }
    if (row < 0) {
      throw new Error('目标文本行已不在终端缓冲区中');
    }
    term.scrollToLine(row);
    const screen = term.element.querySelector('.xterm-screen').getBoundingClientRect();
    const cellWidth = screen.width / term.cols;
    const cellHeight = screen.height / term.rows;
    return {
      startX: screen.x + cellWidth / 4,
      endX: screen.x + (text.length + 0.25) * cellWidth,
      y: screen.y + (row - buffer.viewportY + 0.5) * cellHeight,
    };
  }, marker);
  await page.evaluate(() => navigator.clipboard.writeText(''));
  await page.mouse.move(drag.startX, drag.y);
  await page.mouse.down();
  await page.mouse.move(drag.endX, drag.y, { steps: 8 });
  await page.mouse.up();
  const selected = await page.evaluate(() => window.r27a.activeTerminal.getSelection());
  assert.equal(selected, marker, '必须在已知文本行拖选出完整标记');
  for (const shortcut of ['Meta+c', 'Control+Shift+c']) {
    await page.evaluate(() => navigator.clipboard.writeText(''));
    await page.keyboard.press(shortcut);
    await page.waitForFunction(
      async (expected) => (await navigator.clipboard.readText()) === expected,
      selected,
    );
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), selected);
  }
  // 原生编辑菜单使用的 copy 事件：严格验证事件剪贴板内容。
  const nativeCopy = await input.evaluate((element) => {
    const data = new DataTransfer();
    element.dispatchEvent(
      new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true }),
    );
    return data.getData('text/plain');
  });
  assert.equal(nativeCopy, selected);
  await page.evaluate(() => navigator.clipboard.writeText(''));
  await page.mouse.click((drag.startX + drag.endX) / 2, drag.y, { button: 'right' });
  await page.getByRole('menuitem', { name: '复制', exact: true }).click();
  await page.waitForFunction(
    async (expected) => (await navigator.clipboard.readText()) === expected,
    selected,
  );
  await page.evaluate(() => window.r27a.activeTerminal.clearSelection());
  const beforeMenu = await page.evaluate(() => window.r27a.writes.length);
  await input.focus();
  await page.keyboard.press('Shift+F10');
  await page.getByRole('menu').waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('menu').waitFor({ state: 'hidden' });
  await page.waitForFunction(() =>
    document.activeElement?.classList.contains('xterm-helper-textarea'),
  );
  assert.equal(await page.evaluate(() => window.r27a.writes.length), beforeMenu);

  for (const shortcut of ['Meta+v', 'Control+Shift+v', 'menu']) {
    const outputsBefore = await page.evaluate(
      () =>
        window.r27a.output.split(/\r?\n/u).filter((line) => line === 'R27A_EXPLICIT_PASTE').length,
    );
    await page.evaluate(() => navigator.clipboard.writeText("printf '\\nR27A_EXPLICIT_PASTE\\n'"));
    const before = await page.evaluate(() => window.r27a.writes.length);
    if (shortcut === 'menu') {
      await terminalScreen.click({ button: 'right' });
      await page.getByRole('menuitem', { name: '粘贴', exact: true }).click();
    } else {
      await input.focus();
      await page.keyboard.press(shortcut);
    }
    await page.waitForFunction((count) => window.r27a.writes.length > count, before);
    assert.deepEqual(await page.evaluate((count) => window.r27a.writes.slice(count), before), [
      "printf '\\nR27A_EXPLICIT_PASTE\\n'",
    ]);
    await page.keyboard.press('Enter');
    await page.waitForFunction(
      (count) =>
        window.r27a.output.split(/\r?\n/u).filter((line) => line === 'R27A_EXPLICIT_PASTE').length >
        count,
      outputsBefore,
    );
  }
  await command('exit');
  await page.getByRole('button', { name: '重试', exact: true }).waitFor();
  await page.getByRole('button', { name: '重试', exact: true }).click();
  await command("printf '\\nR27A_RESTART\\n'");
  await output('R27A_RESTART');
  const evidence = '/private/tmp/r27a-browser-evidence';
  await mkdir(evidence, { recursive: true });
  for (const scheme of ['light', 'dark']) {
    await page.evaluate((value) => {
      document.documentElement.dataset.scheme = value;
    }, scheme);
    await page.screenshot({ path: `${evidence}/${scheme}.png` });
  }
  await page.setViewportSize({ width: 430, height: 720 });
  await page.screenshot({ path: `${evidence}/narrow.png` });
  await page.goto(`${base}&deny=1`);
  await page.getByRole('button', { name: '新建终端', exact: true }).first().click();
  await page.getByRole('button', { name: '重新授权', exact: true }).waitFor();
  assert.deepEqual(errors, []);
  console.log(
    'R27a 浏览器行为用例通过；截图在 /private/tmp/r27a-browser-evidence，不能替代原生真机验收。',
  );
} finally {
  if (process.env.R27A_FOCUS_LOG) {
    await page
      .evaluate(() => ({
        events: window.r27aFocusEvents,
        active: document.activeElement?.getAttribute('class'),
      }))
      .then((data) => writeFile(process.env.R27A_FOCUS_LOG, JSON.stringify(data, null, 2)))
      .catch((error) => console.error('焦点诊断记录失败', error.message));
  }
  // 只回收本轮命名空间，失败重跑也不会恢复残留标签或耗尽进程数。
  try {
    const endpoint = 'http://127.0.0.1:4271/__r27a/control';
    const response = await context.request.post(endpoint, {
      data: { runId, method: 'terminal.list' },
    });
    assert.ok(response.ok());
    for (const terminal of await response.json()) {
      const closed = await context.request.post(endpoint, {
        data: { runId, method: 'terminal.close', params: terminal },
      });
      assert.ok(closed.ok());
    }
  } finally {
    await context.close();
    await browser.close();
  }
}
