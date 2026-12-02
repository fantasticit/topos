/* eslint-env browser */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// 复用应用包已安装的 Vite/Playwright，不新增依赖；只在沙箱外启动。
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const app = path.join(root, 'packages/topos-app');
const require = createRequire(path.join(app, 'package.json'));
const { chromium } = require('playwright');
const { createServer } = await import(pathToFileURL(require.resolve('vite')).href);
const { default: react } = await import(
  pathToFileURL(require.resolve('@vitejs/plugin-react')).href
);
let server;
let browser;
let base;
before(async () => {
  const alias = {
    '@fixture/companions': path.join(root, 'packages/topos-plugin-companions/src/surface'),
    '@fixture/channels': path.join(root, 'packages/topos-plugin-assistant-channels/src/surface'),
    '@fixture/skills': path.join(root, 'packages/topos-plugin-skill/src/surface'),
    '@topos/ui': path.join(root, 'packages/topos-ui/src'),
    '@topos/core/protocol': path.join(root, 'packages/topos-core/src/protocol/index.ts'),
    '@topos/core/thinking': path.join(root, 'packages/topos-core/src/model/thinking.ts'),
    '@topos/core/plugin-commands': path.join(root, 'packages/topos-core/src/plugin/commands.ts'),
    '@topos/core/observability': path.join(root, 'packages/topos-core/src/observability/index.ts'),
    '@topos/plugin-contract': path.join(root, 'packages/topos-plugin-contract/src/index.ts'),
    '@topos/plugin-ui-api': path.join(root, 'packages/topos-plugin-ui-api/src/index.ts'),
    '@topos/doctor': path.join(root, 'packages/topos-doctor/src/index.ts'),
    '@': path.join(app, 'src'),
  };
  for (const name of ['react', 'react-dom', 'antd', '@phosphor-icons/react']) {
    const dependencyRequire =
      name === '@phosphor-icons/react'
        ? createRequire(path.join(root, 'packages/topos-plugin-assistant-channels/package.json'))
        : require;
    alias[name] = path.dirname(dependencyRequire.resolve(`${name}/package.json`));
  }
  server = await createServer({
    root,
    configFile: false,
    cacheDir: '/private/tmp/topos-r27e-vite-cache',
    plugins: [react()],
    resolve: { alias, dedupe: ['react', 'react-dom'] },
    server: { host: '127.0.0.1', port: 0 },
  });
  await server.listen();
  base = server.resolvedUrls.local[0];
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  await server?.close();
});

async function openPage(url, width = 1280) {
  const page = await browser.newPage({
    viewport: { width, height: 1000 },
    reducedMotion: process.env.R27E_REDUCED_MOTION === '1' ? 'reduce' : 'no-preference',
  });
  page.on('pageerror', (error) => assert.fail(error.message));
  await page.goto(`${base}${url}`);
  return page;
}

for (const empty of [false, true]) {
  test(`对话切换逐帧：目标空白=${empty}`, async () => {
    const page = await openPage(
      `packages/topos-app/test/conversation-switch.html${empty ? '?empty=1' : ''}`,
    );
    try {
      await page.waitForSelector('[data-view="transcript"] [data-row]');
      await page.waitForSelector('[contenteditable="true"]');
      const trace = await page.evaluate(
        async ({ empty, mutation }) => {
          const root = document.querySelector('[data-main]');
          const header = document.querySelector('[data-workbar]');
          const editor = document.querySelector('[contenteditable="true"]');
          const original = document.querySelector('[data-view="transcript"]').textContent;
          const samples = [];
          let frame = 0;
          const visibility = (node) => {
            let opacity = 1;
            let visible = Boolean(node?.isConnected && node.getClientRects().length);
            for (let parent = node; parent; parent = parent.parentElement) {
              const style = getComputedStyle(parent);
              opacity *= Number(style.opacity);
              visible &&= style.visibility !== 'hidden' && style.display !== 'none';
            }
            return { connected: node?.isConnected ?? false, visible, opacity };
          };
          const sample = () => {
            const transcript = document.querySelector('[data-view="transcript"]');
            const currentEditor = document.querySelector('[contenteditable="true"]');
            const currentHeader = document.querySelector('[data-workbar]');
            samples.push({
              frame,
              sessionId: root.dataset.sessionId,
              text: transcript?.textContent,
              transcript: visibility(transcript),
              editor: visibility(currentEditor),
              header: visibility(currentHeader),
              sameHeader: currentHeader === header,
              sameEditor: currentEditor === editor,
              skeletons: document.querySelectorAll('.ant-skeleton, [data-wait-skeleton]').length,
            });
          };
          sample();
          document.querySelector('[data-switch-request]').click();
          await new Promise((resolve) => {
            const tick = () => {
              frame += 1;
              if (mutation === 'switch' && frame === 2) {
                document.querySelector('[data-view="transcript"]').style.opacity = '0';
              }
              sample();
              if (frame === 6) {
                document.querySelector('[data-switch-release]').click();
              }
              if (frame === 16) {
                resolve();
              } else {
                requestAnimationFrame(tick);
              }
            };
            requestAnimationFrame(tick);
          });
          return { original, empty, samples };
        },
        { empty, mutation: process.env.R27E_MUTATION ?? '' },
      );
      console.log('R27e-rAF', JSON.stringify(trace));
      assert.ok(trace.original.length > 0);
      assert.ok(
        trace.samples.slice(0, 7).every((s) => s.text === trace.original),
        '加载空窗丢失旧内容',
      );
      for (const sample of trace.samples) {
        assert.ok(sample.sameHeader && sample.sameEditor, '头部或输入框重挂');
        assert.equal(sample.skeletons, 0, '骨架闪现');
        for (const part of [sample.transcript, sample.editor, sample.header]) {
          assert.ok(part.connected && part.visible && part.opacity >= 0.999, '内容消失或整块渐变');
        }
        if (!empty) {
          assert.ok(sample.text.length > 0, '转录出现空白帧');
        }
      }
      assert.equal(trace.samples.at(-1).sessionId, 'b');
      assert.notEqual(trace.samples.at(-1).text, trace.original);
      if (empty) {
        assert.equal(trace.samples.at(-1).text, '');
      }
    } finally {
      await page.close();
    }
  });
}

async function spacing(page) {
  return page.evaluate(() =>
    [...document.querySelectorAll('[data-settings-section], [data-basic-profile-fields]')]
      .filter((section) => section.getClientRects().length > 0)
      .map((section) => {
        let previous = section.previousElementSibling;
        let ancestor = section;
        while (
          !previous &&
          ancestor.parentElement &&
          !ancestor.parentElement.matches('[data-fixture-ready], .ant-modal-body')
        ) {
          ancestor = ancestor.parentElement;
          previous = ancestor.previousElementSibling;
        }
        while (
          previous &&
          (!previous.getClientRects().length || getComputedStyle(previous).display === 'none')
        ) {
          previous = previous.previousElementSibling;
        }
        const heading = section.querySelector('h2, h3') ?? section;
        const gap = previous
          ? heading.getBoundingClientRect().top - previous.getBoundingClientRect().bottom
          : null;
        return { title: heading.textContent, gap };
      }),
  );
}
for (const scheme of ['light', 'dark']) {
  for (const width of [1280, 430]) {
    test(`分节间距：${scheme}/${width}`, async () => {
      const page = await openPage(
        `tools/r27e-surface.html?surface=companions&scheme=${scheme}`,
        width,
      );
      const coverage = [];
      try {
        for (const tab of ['基本资料', '记忆', '能力']) {
          await page.getByRole('tab', { name: tab, exact: true }).click();
          if (tab === '记忆') {
            await page.getByRole('textbox', { name: '新增记忆', exact: true }).waitFor();
          }
          if (tab === '能力') {
            await page.getByRole('switch').first().waitFor();
          }
          if (process.env.R27E_MUTATION === 'spacing' && tab === '记忆') {
            await page.evaluate(() => {
              const stack = document.querySelector('[data-settings-section]').parentElement;
              stack.style.setProperty('row-gap', '0px', 'important');
              for (const section of stack.querySelectorAll('[data-settings-section]')) {
                section.style.paddingBlockStart = '0px';
              }
            });
          }
          const rows = await spacing(page);
          assert.ok(rows.length > 0, '分节扫描未命中');
          coverage.push({ surface: `伙伴/${tab}`, rows });
          for (const row of rows) {
            if (row.gap !== null) {
              assert.ok(row.gap >= 24, JSON.stringify(row));
            }
          }
          if (tab === '记忆') {
            const hint = await page.locator('[data-settings-hint]').evaluate((node) => {
              const heading = node.closest('[data-settings-section]').querySelector('header');
              const description = heading.querySelector('p');
              return {
                gap: node.getBoundingClientRect().top - heading.getBoundingClientRect().bottom,
                size: parseFloat(getComputedStyle(node).fontSize),
                descriptionSize: parseFloat(getComputedStyle(description).fontSize),
              };
            });
            assert.equal(hint.gap, 12);
            assert.ok(hint.size <= hint.descriptionSize);
          }
        }
        for (const surface of ['channels', 'skills']) {
          await page.goto(`${base}tools/r27e-surface.html?surface=${surface}&scheme=${scheme}`);
          if (surface === 'skills') {
            await page.getByRole('button', { name: '添加来源', exact: true }).click();
          }
          await page.waitForSelector('[data-settings-section]');
          const rows = await spacing(page);
          assert.ok(rows.length > 0);
          if (surface === 'channels') {
            assert.ok(
              rows.some((row) => row.gap !== null),
              '未覆盖第二分节',
            );
          }
          coverage.push({ surface, rows });
          for (const row of rows) {
            if (row.gap !== null) {
              assert.ok(row.gap >= 24, JSON.stringify(row));
            }
          }
        }
        console.log('R27e-spacing', JSON.stringify({ scheme, width, coverage }));
      } finally {
        await page.close();
      }
    });
  }
}
